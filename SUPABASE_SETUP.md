# HƯỚNG DẪN THIẾT LẬP SUPABASE CHO PHÒNG ONLINE ĐỒNG BỘ (REALTIME)

Để kích hoạt tính năng **Đồng bộ Thời Gian Thực (Multi-Host / Viewer)** giữa nhiều điện thoại trên sân cầu lông, bạn chỉ cần thực hiện 3 bước đơn giản (hoàn toàn miễn phí trên Supabase Free Tier).

---

## BƯỚC 1: TẠO DỰ ÁN TRÊN SUPABASE (NẾU CHƯA CÓ)
1. Đăng ký/Đăng nhập tại [https://supabase.com](https://supabase.com).
2. Bấm **"New Project"**, nhập tên dự án (ví dụ: `badminton-app`), chọn mật khẩu database và khu vực gần Việt Nam nhất (ví dụ: `Southeast Asia - Singapore`).
3. Đợi khoảng 1-2 phút để Supabase khởi tạo dự án.

---

## BƯỚC 2: CHẠY SCRIPT SQL TẠO BẢNG `badminton_rooms`
1. Vào menu **SQL Editor** ở thanh menu bên trái của Supabase Dashboard.
2. Bấm **"New Query"**, dán toàn bộ đoạn mã SQL dưới đây và bấm **"Run"**:

```sql
-- 1. Tạo bảng lưu trữ phòng cầu lông
create table if not exists public.badminton_rooms (
  room_code text primary key,
  pin_code text not null default '1234',
  session_data jsonb not null,
  settlement_data jsonb,
  updated_at bigint not null,
  updated_by text not null
);

-- 2. Kích hoạt Row Level Security (RLS)
alter table public.badminton_rooms enable row level security;

-- 3. Tạo policy cho phép đọc và ghi tự do theo room_code
drop policy if exists "Allow public read and write by room_code" on public.badminton_rooms;
create policy "Allow public read and write by room_code"
  on public.badminton_rooms
  for all
  using (true)
  with check (true);

-- 4. Bật Realtime cho bảng badminton_rooms để đồng bộ tức thì
alter publication supabase_realtime add table public.badminton_rooms;

-- 5. Tạo Storage bucket công khai lưu ảnh biên lai chuyển khoản (tính năng Alobo)
insert into storage.buckets (id, name, public)
values ('payment-receipts', 'payment-receipts', true)
on conflict (id) do update set public = true;

drop policy if exists "Public read receipts" on storage.objects;
create policy "Public read receipts"
  on storage.objects for select
  using (bucket_id = 'payment-receipts');

drop policy if exists "Public upload receipts" on storage.objects;
create policy "Public upload receipts"
  on storage.objects for insert
  with check (bucket_id = 'payment-receipts');

drop policy if exists "Public update receipts" on storage.objects;
create policy "Public update receipts"
  on storage.objects for update
  using (bucket_id = 'payment-receipts');

drop policy if exists "Public delete receipts" on storage.objects;
create policy "Public delete receipts"
  on storage.objects for delete
  using (bucket_id = 'payment-receipts');
```

---

## BƯỚC 2B: CHẠY MIGRATION SQL CHO LỊCH TUẦN CLB (`clubs`, `club_members`, `member_schedules`)
Để bật tính năng **Lịch tuần & Chốt sân CLB** (một link `?club=` duy nhất, lưới **18 kíp `06:00–24:00`**, lịch cứng hàng tuần + lịch theo tuần ISO, bảo mật PIN phía server bằng `pgcrypto`):

1. Mở file migration [supabase/migrations/001_club_schedule_schema.sql](supabase/migrations/001_club_schedule_schema.sql) trong dự án.
2. Trong Supabase Dashboard -> **SQL Editor** -> bấm **"New Query"**, dán toàn bộ nội dung file `001_club_schedule_schema.sql` và bấm **"Run"**.
3. Script thiết lập đầy đủ & an toàn (idempotent — có thể chạy lại bất kỳ lúc nào mà không mất dữ liệu cũ):
   - Bật extension `pgcrypto` trong schema `extensions`.
   - Tạo 3 bảng:
     - `public.clubs` (`club_code`, `name`, `host_pin_hash`, `active_rooms`, `locked_weeks`, `settings`).
     - `public.club_members` (`id` UUID, `club_code`, `name`, `gender`, `rank`, `rank_score`, `no_singles`, `pin_hash`, cột sinh `has_pin`, `is_active`, `auth_user_id` nullable).
     - `public.member_schedules` (`week_key` là `'FIXED'` hoặc `'YYYY-Www'`, `busy_slots` tối đa 126 kíp `0-6..6-23`, `note`, unique `(club_code, week_key, member_id)`).
   - Bật RLS, thu hồi quyền `SELECT` cột nhạy cảm `host_pin_hash` / `pin_hash` khỏi `anon` & `authenticated` bằng column-level `GRANT SELECT`, và bật Realtime cho cả 3 bảng (loại trừ `pin_hash` & cột sinh `has_pin` khỏi publication PG 15–17).
   - Tạo đầy đủ **12 RPC `SECURITY DEFINER`** (`SET search_path = public, extensions`, gọi tường minh `extensions.crypt` / `extensions.gen_salt`): `create_club`, `verify_club_host_pin`, `update_club_settings`, `set_club_week_lock`, `upsert_club_active_room`, `remove_club_active_room`, `register_club_member`, `update_club_member_by_host`, `delete_club_member_by_host`, `set_member_pin`, `verify_member_pin`, `upsert_member_schedule` (validate khóa kíp `^[0-6]-(6|7|8|9|1[0-9]|2[0-3])$` và tối đa `126` kíp/tuần).

> **Lưu ý khi nâng cấp từ bản 17 kíp (`7h–24h`) lên 18 kíp (`6h–24h`):** Nếu bạn đã từng chạy bản `001_club_schedule_schema.sql` trước đó, **bắt buộc chạy lại** file `001_club_schedule_schema.sql` trong SQL Editor để `CREATE OR REPLACE FUNCTION public.upsert_member_schedule` cập nhật regex cho phép khung `06:00–07:00` (`*-6`) và trần `126` kíp/tuần.

---

## BƯỚC 2C: CHẠY MIGRATION 002 — XÓA PHÒNG / XÓA CLB CÓ PIN & CHỐNG SPAM RÁC
1. Mở file [supabase/migrations/002_cleanup_and_delete_rpcs.sql](supabase/migrations/002_cleanup_and_delete_rpcs.sql) trong dự án.
2. Trong Supabase Dashboard -> **SQL Editor** -> bấm **"New Query"**, dán toàn bộ nội dung file `002_cleanup_and_delete_rpcs.sql` và bấm **"Run"** (chạy sau Bước 2 và Bước 2B).
3. Script bổ sung an toàn (idempotent, mọi hàm `SECURITY DEFINER` đều khóa `SET search_path = public, extensions`):
   - `delete_club_with_pin(p_club_code, p_host_pin)`: xác thực `host_pin_hash` của CLB, xóa cascade `member_schedules`, `club_members`, các phòng thuộc CLB trong `public.badminton_rooms` và dòng `clubs`.
   - `delete_room_with_pin(p_room_code, p_pin)`: xác thực khớp Room PIN (`badminton_rooms.pin_code`) **hoặc** `host_pin_hash` của CLB cha chứa phòng đó; xóa dòng phòng và tự gỡ mã phòng khỏi `clubs.active_rooms`.
   - `cleanup_stale_records()`: tự động dọn phòng trống (`0 người`) không cập nhật quá `24 hours`, phòng cũ quá `14 days`, và gỡ mã phòng không còn tồn tại khỏi `clubs.active_rooms` (được gọi nhẹ tự động mỗi khi tạo phòng/CLB mới).
   - Cập nhật `upsert_club_active_room`: giới hạn tối đa **3 phòng LIVE** hoạt động cùng lúc trên mỗi CLB (`MAX_ACTIVE_ROOMS_REACHED`).
4. **(Tùy chọn) Lập lịch dọn rác định kỳ hàng ngày với `pg_cron`:** Nếu dự án Supabase của bạn đã bật extension `pg_cron` (Database -> Extensions -> `pg_cron`), có thể chạy thêm đoạn SQL tùy chọn sau trong SQL Editor:
   ```sql
   create extension if not exists pg_cron with schema extensions;
   select cron.schedule(
     'badminton-daily-stale-cleanup',
     '15 20 * * *', -- 03:15 sáng giờ Việt Nam (UTC+7)
     $$select public.cleanup_stale_records();$$
   );
   ```

---

## BƯỚC 3: LẤY THÔNG TIN KẾT NỐI (URL & ANON KEY)
1. Vào menu **Project Settings** (icon Bánh răng góc dưới bên trái) -> Chọn mục **API**.
2. Sao chép 2 thông tin:
   - **Project URL** (dạng `https://xyz...supabase.co`)
   - **anon public API Key** (chuỗi dài bắt đầu bằng `eyJ...`)

3. **Cấu hình vào ứng dụng**:
   - **Cách 1 (Khuyên dùng khi dev / deploy Vercel)**: Tạo file `.env` ở thư mục gốc của dự án:
     ```env
     VITE_SUPABASE_URL=https://xyz...supabase.co
     VITE_SUPABASE_ANON_KEY=eyJ...
     ```
   - **Cách 2 (Tiện lợi nhất trên điện thoại)**: Mở web -> Bấm nút **"Phòng Online"** trên Header -> Vào tab **"Cấu hình Supabase"** -> Dán trực tiếp URL & Key vào và bấm **"Lưu cấu hình"**. Dữ liệu sẽ được lưu an toàn vào `localStorage` của trình duyệt.

