-- =============================================================================
-- Migration 002: Stage C — Xóa Phòng/CLB có xác thực PIN, Giới hạn 3 phòng LIVE
--                & Tự động dọn dữ liệu rác (Lazy Cleanup / pg_cron)
-- Yêu cầu chạy SAU: 001_club_schedule_schema.sql và bảng public.badminton_rooms
-- Mọi RPC SECURITY DEFINER đều khóa cứng search_path = public, extensions.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- -----------------------------------------------------------------------------
-- 1. cleanup_stale_records: Dọn phòng trống > 24h, phòng cũ > 14 ngày
--    và gỡ các mã phòng đã bị xóa khỏi public.clubs.active_rooms
-- -----------------------------------------------------------------------------
create or replace function public.cleanup_stale_records()
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_now_ms bigint := (floor(extract(epoch from now()) * 1000))::bigint;
  v_cutoff_24h_ms bigint := v_now_ms - 86400000;     -- 24 hours
  v_cutoff_14d_ms bigint := v_now_ms - 1209600000;   -- 14 days
  v_deleted_rooms integer := 0;
  v_cleaned_clubs integer := 0;
begin
  if to_regclass('public.badminton_rooms') is not null then
    -- 1.1 Xóa phòng trống (0 người trong session_data->'players') quá 24h
    --     hoặc phòng cũ không cập nhật quá 14 ngày
    delete from public.badminton_rooms br
    where (
      coalesce(
        jsonb_array_length(
          case
            when jsonb_typeof(br.session_data->'players') = 'array' then br.session_data->'players'
            else '[]'::jsonb
          end
        ),
        0
      ) = 0
      and (
        case
          when br.updated_at < 100000000000 then br.updated_at * 1000
          else br.updated_at
        end
      ) < v_cutoff_24h_ms
    )
    or (
      (
        case
          when br.updated_at < 100000000000 then br.updated_at * 1000
          else br.updated_at
        end
      ) < v_cutoff_14d_ms
    );

    get diagnostics v_deleted_rooms = row_count;

    -- 1.2 Dọn các mã phòng không còn tồn tại trong badminton_rooms khỏi clubs.active_rooms
    update public.clubs c
    set
      active_rooms = coalesce(
        (
          select jsonb_agg(elem)
          from jsonb_array_elements(
            case when jsonb_typeof(c.active_rooms) = 'array' then c.active_rooms else '[]'::jsonb end
          ) as elem
          where exists (
            select 1
            from public.badminton_rooms br
            where upper(btrim(br.room_code)) = upper(btrim(coalesce(elem->>'roomCode', '')))
          )
        ),
        '[]'::jsonb
      ),
      updated_at = now()
    where jsonb_typeof(c.active_rooms) = 'array'
      and jsonb_array_length(c.active_rooms) > 0
      and exists (
        select 1
        from jsonb_array_elements(c.active_rooms) as elem
        where not exists (
          select 1
          from public.badminton_rooms br
          where upper(btrim(br.room_code)) = upper(btrim(coalesce(elem->>'roomCode', '')))
        )
      );

    get diagnostics v_cleaned_clubs = row_count;
  end if;

  return jsonb_build_object(
    'deletedRooms', v_deleted_rooms,
    'cleanedClubs', v_cleaned_clubs
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Cập nhật create_club: Tích hợp lazy cleanup nhẹ khi khởi tạo CLB mới
-- -----------------------------------------------------------------------------
create or replace function public.create_club(
  p_club_code text,
  p_name text,
  p_host_pin text,
  p_settings jsonb default null
)
returns table (
  club_code text,
  name text,
  active_rooms jsonb,
  locked_weeks jsonb,
  settings jsonb,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_code text := upper(btrim(coalesce(p_club_code, '')));
  v_name text := btrim(coalesce(p_name, ''));
  v_pin text := btrim(coalesce(p_host_pin, ''));
  v_settings jsonb;
  v_row public.clubs%rowtype;
begin
  -- Lazy cleanup nhẹ dữ liệu phòng rác / hết hạn
  begin
    perform public.cleanup_stale_records();
  exception
    when others then
      null;
  end;

  if v_code !~ '^[A-Z0-9][A-Z0-9_-]{2,31}$' then
    raise exception 'INVALID_CLUB_CODE';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 80 then
    raise exception 'INVALID_CLUB_NAME';
  end if;
  if char_length(v_pin) < 4 or char_length(v_pin) > 32 then
    raise exception 'INVALID_HOST_PIN_FORMAT';
  end if;
  if p_settings is not null and jsonb_typeof(p_settings) <> 'object' then
    raise exception 'INVALID_SETTINGS';
  end if;

  v_settings := jsonb_build_object(
    'allowSelfRegister', true,
    'defaultDurationHours', 2,
    'minPlayersPerShift', 4,
    'timezone', 'Asia/Ho_Chi_Minh'
  ) || coalesce(p_settings, '{}'::jsonb);

  begin
    insert into public.clubs (club_code, name, host_pin_hash, settings)
    values (
      v_code,
      v_name,
      extensions.crypt(v_pin, extensions.gen_salt('bf', 8)),
      v_settings
    )
    returning * into v_row;
  exception
    when unique_violation then
      raise exception 'CLUB_ALREADY_EXISTS';
  end;

  return query
  select
    v_row.club_code,
    v_row.name,
    v_row.active_rooms,
    v_row.locked_weeks,
    v_row.settings,
    v_row.created_at,
    v_row.updated_at;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Cập nhật upsert_club_active_room: Chống spam tối đa 3 phòng LIVE / CLB
-- -----------------------------------------------------------------------------
create or replace function public.upsert_club_active_room(
  p_club_code text,
  p_host_pin text,
  p_room jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_code text := upper(btrim(coalesce(p_club_code, '')));
  v_club public.clubs%rowtype;
  v_room_code text;
  v_room_exists_in_db boolean := false;
  v_other_rooms jsonb;
  v_next_rooms jsonb;
begin
  if p_room is null or jsonb_typeof(p_room) <> 'object' then
    raise exception 'INVALID_ROOM_PAYLOAD';
  end if;

  v_room_code := upper(btrim(coalesce(p_room->>'roomCode', '')));
  if v_room_code = '' then
    raise exception 'INVALID_ROOM_CODE';
  end if;

  -- Dọn nhẹ phòng quá hạn trước khi kiểm tra trần 3 phòng LIVE
  begin
    perform public.cleanup_stale_records();
  exception
    when others then
      null;
  end;

  select * into v_club
  from public.clubs c
  where c.club_code = v_code;

  if not found then
    raise exception 'CLUB_NOT_FOUND';
  end if;

  if coalesce(btrim(p_host_pin), '') = ''
     or v_club.host_pin_hash <> extensions.crypt(btrim(p_host_pin), v_club.host_pin_hash) then
    raise exception 'INVALID_HOST_PIN';
  end if;

  if to_regclass('public.badminton_rooms') is not null then
    select exists (
      select 1
      from public.badminton_rooms br
      where upper(btrim(br.room_code)) = v_room_code
    )
    into v_room_exists_in_db;
  end if;

  select coalesce(jsonb_agg(elem), '[]'::jsonb)
  into v_other_rooms
  from jsonb_array_elements(
    case when jsonb_typeof(v_club.active_rooms) = 'array' then v_club.active_rooms else '[]'::jsonb end
  ) as elem
  where upper(btrim(coalesce(elem->>'roomCode', ''))) <> v_room_code
    and (
      not v_room_exists_in_db
      or exists (
        select 1
        from public.badminton_rooms br
        where upper(btrim(br.room_code)) = upper(btrim(coalesce(elem->>'roomCode', '')))
      )
    );

  -- Giới hạn tối đa 3 phòng LIVE đang hoạt động trên mỗi CLB
  if jsonb_array_length(v_other_rooms) >= 3 then
    raise exception 'MAX_ACTIVE_ROOMS_REACHED';
  end if;

  v_next_rooms := v_other_rooms || jsonb_build_array(
    jsonb_build_object(
      'label', coalesce(nullif(btrim(p_room->>'label'), ''), v_room_code),
      'createdAt', coalesce(nullif(btrim(p_room->>'createdAt'), ''), to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
    ) || p_room || jsonb_build_object('roomCode', v_room_code)
  );

  update public.clubs c
  set active_rooms = v_next_rooms, updated_at = now()
  where c.club_code = v_code;

  return v_next_rooms;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. delete_club_with_pin: Xác thực host_pin_hash của CLB, xóa toàn bộ
--    member_schedules, club_members, các phòng thuộc CLB và dòng clubs
-- -----------------------------------------------------------------------------
create or replace function public.delete_club_with_pin(
  p_club_code text,
  p_host_pin text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_code text := upper(btrim(coalesce(p_club_code, '')));
  v_pin text := btrim(coalesce(p_host_pin, ''));
  v_club public.clubs%rowtype;
  v_room_codes text[];
begin
  if v_code = '' then
    raise exception 'INVALID_CLUB_CODE';
  end if;

  select * into v_club
  from public.clubs c
  where c.club_code = v_code;

  if not found then
    raise exception 'CLUB_NOT_FOUND';
  end if;

  if v_pin = ''
     or v_club.host_pin_hash <> extensions.crypt(v_pin, v_club.host_pin_hash) then
    raise exception 'INVALID_HOST_PIN';
  end if;

  -- Thu thập danh sách phòng LIVE gắn với CLB để xóa khỏi badminton_rooms
  select coalesce(array_agg(distinct upper(btrim(elem->>'roomCode'))), array[]::text[])
  into v_room_codes
  from jsonb_array_elements(
    case when jsonb_typeof(v_club.active_rooms) = 'array' then v_club.active_rooms else '[]'::jsonb end
  ) as elem
  where coalesce(btrim(elem->>'roomCode'), '') <> '';

  if to_regclass('public.badminton_rooms') is not null
     and coalesce(array_length(v_room_codes, 1), 0) > 0 then
    delete from public.badminton_rooms br
    where upper(btrim(br.room_code)) = any(v_room_codes);
  end if;

  -- Xóa tường minh lịch báo, danh sách thành viên và dòng CLB
  delete from public.member_schedules ms where ms.club_code = v_code;
  delete from public.club_members cm where cm.club_code = v_code;
  delete from public.clubs c where c.club_code = v_code;

  return jsonb_build_object(
    'clubCode', v_code,
    'deletedRoomCodes', to_jsonb(v_room_codes)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. delete_room_with_pin: Xác thực Room PIN (badminton_rooms.pin_code)
--    HOẶC host_pin_hash của CLB cha chứa phòng đó; xóa dòng phòng và gỡ mã
--    phòng khỏi clubs.active_rooms
-- -----------------------------------------------------------------------------
create or replace function public.delete_room_with_pin(
  p_room_code text,
  p_pin text
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_room_code text := upper(btrim(coalesce(p_room_code, '')));
  v_pin text := btrim(coalesce(p_pin, ''));
  v_room_pin text := null;
  v_room_found boolean := false;
  v_in_any_club boolean := false;
  v_authorized boolean := false;
begin
  if v_room_code = '' then
    raise exception 'INVALID_ROOM_CODE';
  end if;

  if to_regclass('public.badminton_rooms') is not null then
    select br.pin_code
    into v_room_pin
    from public.badminton_rooms br
    where upper(btrim(br.room_code)) = v_room_code
    limit 1;

    v_room_found := found;
  end if;

  select exists (
    select 1
    from public.clubs c,
    lateral jsonb_array_elements(
      case when jsonb_typeof(c.active_rooms) = 'array' then c.active_rooms else '[]'::jsonb end
    ) as elem
    where upper(btrim(coalesce(elem->>'roomCode', ''))) = v_room_code
  )
  into v_in_any_club;

  if not v_room_found and not v_in_any_club then
    raise exception 'ROOM_NOT_FOUND';
  end if;

  if v_pin <> '' then
    if v_room_found and btrim(coalesce(v_room_pin, '')) = v_pin then
      v_authorized := true;
    elsif exists (
      select 1
      from public.clubs c,
      lateral jsonb_array_elements(
        case when jsonb_typeof(c.active_rooms) = 'array' then c.active_rooms else '[]'::jsonb end
      ) as elem
      where upper(btrim(coalesce(elem->>'roomCode', ''))) = v_room_code
        and c.host_pin_hash = extensions.crypt(v_pin, c.host_pin_hash)
    ) then
      v_authorized := true;
    end if;
  end if;

  if not v_authorized then
    raise exception 'INVALID_ROOM_PIN';
  end if;

  if to_regclass('public.badminton_rooms') is not null then
    delete from public.badminton_rooms br
    where upper(btrim(br.room_code)) = v_room_code;
  end if;

  update public.clubs c
  set
    active_rooms = coalesce(
      (
        select jsonb_agg(elem)
        from jsonb_array_elements(
          case when jsonb_typeof(c.active_rooms) = 'array' then c.active_rooms else '[]'::jsonb end
        ) as elem
        where upper(btrim(coalesce(elem->>'roomCode', ''))) <> v_room_code
      ),
      '[]'::jsonb
    ),
    updated_at = now()
  where exists (
    select 1
    from jsonb_array_elements(
      case when jsonb_typeof(c.active_rooms) = 'array' then c.active_rooms else '[]'::jsonb end
    ) as elem
    where upper(btrim(coalesce(elem->>'roomCode', ''))) = v_room_code
  );

  return true;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Cấp quyền EXECUTE cho anon & authenticated (thu hồi từ PUBLIC)
-- -----------------------------------------------------------------------------
revoke all on function public.cleanup_stale_records() from public;
grant execute on function public.cleanup_stale_records() to anon, authenticated;

revoke all on function public.create_club(text, text, text, jsonb) from public;
grant execute on function public.create_club(text, text, text, jsonb) to anon, authenticated;

revoke all on function public.upsert_club_active_room(text, text, jsonb) from public;
grant execute on function public.upsert_club_active_room(text, text, jsonb) to anon, authenticated;

revoke all on function public.delete_club_with_pin(text, text) from public;
grant execute on function public.delete_club_with_pin(text, text) to anon, authenticated;

revoke all on function public.delete_room_with_pin(text, text) from public;
grant execute on function public.delete_room_with_pin(text, text) to anon, authenticated;
