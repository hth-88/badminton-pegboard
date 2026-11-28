import { describe, expect, it, vi } from 'vitest';
import {
  buildAllSlotKeys,
  buildWeeklyScheduleView,
  computeHeatmap,
  copyFixedScheduleToWeek,
  copyFixedSlotsForMember,
  doHeatmapSlotsOverlap,
  formatHourPoint,
  formatWindowLabel,
  getCoveredSlotKeysForWindow,
  getIsoWeekDateRange,
  getIsoWeekKeyFromDate,
  getIsoWeeksInYear,
  getScheduleSubmissionSummary,
  isIsoWeekKey,
  isValidSlotKey,
  isValidWeekKey,
  makeSlotKey,
  normalizeBusySlots,
  parseSlotKey,
  findFullCoverageSlot,
  getTimeOfDayBucket,
  getTimePriority,
  getWeeklySessionTimePriority,
  MIN_SESSION_PLAYERS,
  rankGoldenSlots,
  setDayBusySlots,
  shiftIsoWeekKey,
  suggestTwoShifts,
  suggestWeeklySessions,
  toggleBusySlot,
  TOTAL_WEEKLY_SLOTS,
  isInheritedFixedEntry,
  resolveEffectiveWeekEntries,
} from '../scheduleEngine';
import type { ClubMember, MemberScheduleEntry, ScheduleSlotKey, WeekKey } from '../../types/schedule';

function makeMember(
  id: string,
  name: string,
  overrides: Partial<ClubMember> = {}
): ClubMember {
  return {
    id,
    clubCode: 'CLB-TEST',
    name,
    gender: 'M',
    rank: 'tb',
    rankScore: 10,
    noSingles: false,
    hasPin: false,
    isActive: true,
    authUserId: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeScheduleEntry(
  memberId: string,
  busySlots: ScheduleSlotKey[],
  weekKey: WeekKey = '2026-W48',
  note = ''
): MemberScheduleEntry {
  return {
    id: `sched_${weekKey}_${memberId}`,
    clubCode: 'CLB-TEST',
    weekKey,
    memberId,
    busySlots,
    note,
    updatedAt: '2026-11-24T10:00:00Z',
  };
}

describe('Phase 2 — Pure Schedule Engine (src/engine/scheduleEngine.ts)', () => {
  describe('1. Lưới 18 kíp (6h–24h) × 7 ngày (T2..CN)', () => {
    it('sinh đủ 126 kíp hợp lệ từ 0-6 tới 6-23 và validate chặt chẽ khóa kíp', () => {
      const allKeys = buildAllSlotKeys();
      expect(TOTAL_WEEKLY_SLOTS).toBe(126);
      expect(allKeys).toHaveLength(126);
      expect(allKeys[0]).toBe('0-6');
      expect(allKeys[17]).toBe('0-23');
      expect(allKeys[125]).toBe('6-23');

      expect(isValidSlotKey('0-6')).toBe(true);
      expect(isValidSlotKey('0-7')).toBe(true);
      expect(isValidSlotKey('4-19')).toBe(true);
      expect(isValidSlotKey('6-23')).toBe(true);

      // Các kíp ngoài biên hoặc sai định dạng phải bị từ chối
      expect(isValidSlotKey('0-5')).toBe(false);
      expect(isValidSlotKey('0-24')).toBe(false);
      expect(isValidSlotKey('7-19')).toBe(false);
      expect(isValidSlotKey('-1-19')).toBe(false);
      expect(isValidSlotKey('0-06')).toBe(false);
      expect(isValidSlotKey('0-07')).toBe(false);
      expect(isValidSlotKey('0-19.5')).toBe(false);
      expect(parseSlotKey('')).toBeNull();
    });

    it('normalizeBusySlots, toggleBusySlot và setDayBusySlots hoạt động bất biến và đúng thứ tự thời gian', () => {
      const messy = ['2-20', '0-19', '0-6', '0-8', '2-20', 'invalid-slot', '0-5', '0-24', '6-7'];
      expect(normalizeBusySlots(messy)).toEqual(['0-6', '0-8', '0-19', '2-20', '6-7']);

      const initial: ScheduleSlotKey[] = ['1-19'];
      const toggledOn = toggleBusySlot(initial, '1-18');
      expect(toggledOn).toEqual(['1-18', '1-19']);
      expect(initial).toEqual(['1-19']); // Không mutate mảng gốc

      const toggledOff = toggleBusySlot(toggledOn, '1-19');
      expect(toggledOff).toEqual(['1-18']);

      const fullTuesday = setDayBusySlots(['0-19'], 1, true);
      expect(fullTuesday).toHaveLength(19); // 1 kíp T2 + 18 kíp T3 (6..23)
      const clearedTuesday = setDayBusySlots(fullTuesday, 1, false);
      expect(clearedTuesday).toEqual(['0-19']);
    });

    it('định dạng nhãn giờ hỗ trợ cả giờ chẵn và khung lẻ 30 phút (1.5h)', () => {
      expect(formatHourPoint(7)).toBe('7h');
      expect(formatHourPoint(20.5)).toBe('20h30');
      expect(formatWindowLabel(1, 19, 20.5)).toBe('T3 · 19h–20h30');
      expect(formatWindowLabel(6, 22, 24)).toBe('CN · 22h–24h');
    });
  });

  describe('2. Tuần ISO (YYYY-Www) & Sao chép lịch FIXED sang YYYY-Www', () => {
    it('xác định chính xác năm có 52 tuần vs 53 tuần và dịch tuần qua giao thừa', () => {
      expect(getIsoWeeksInYear(2025)).toBe(52);
      expect(getIsoWeeksInYear(2026)).toBe(53);
      expect(getIsoWeeksInYear(2020)).toBe(53);

      expect(isValidWeekKey('FIXED')).toBe(true);
      expect(isValidWeekKey('2026-W48')).toBe(true);
      expect(isValidWeekKey('2026-W53')).toBe(true);
      expect(isValidWeekKey('2025-W53')).toBe(false); // 2025 chỉ có 52 tuần
      expect(isValidWeekKey('2026-W00')).toBe(false);
      expect(isValidWeekKey('2026-W54')).toBe(false);

      expect(shiftIsoWeekKey('2025-W52', 1)).toBe('2026-W01');
      expect(shiftIsoWeekKey('2026-W52', 1)).toBe('2026-W53');
      expect(shiftIsoWeekKey('2026-W53', 1)).toBe('2027-W01');
      expect(shiftIsoWeekKey('FIXED', 1)).toBeNull();
    });

    it('tính tuần ISO theo múi giờ Asia/Ho_Chi_Minh chính xác tại ranh giới Chủ Nhật / Thứ Hai', () => {
      // 2026-11-22T18:00:00Z là 01:00 sáng Thứ Hai 23/11/2026 giờ Việt Nam (UTC+7) -> sang tuần W48
      const crossMidnight = new Date('2026-11-22T18:00:00.000Z');
      expect(getIsoWeekKeyFromDate(crossMidnight, 'Asia/Ho_Chi_Minh')).toBe('2026-W48');
      expect(getIsoWeekKeyFromDate(crossMidnight, 'UTC')).toBe('2026-W47');

      const range = getIsoWeekDateRange('2026-W48');
      expect(range?.mondayIso).toBe('2026-11-23');
      expect(range?.sundayIso).toBe('2026-11-29');
    });

    it('copyFixedSlotsForMember hỗ trợ OVERWRITE, MERGE_UNION và ONLY_IF_NOT_SUBMITTED', () => {
      const fixed = { busySlots: ['0-19', '2-20'] as ScheduleSlotKey[], note: 'Lịch học tối' };
      const existing = { busySlots: ['4-19'] as ScheduleSlotKey[], note: 'Bận tiệc cưới T6' };

      expect(
        copyFixedSlotsForMember(fixed, { mode: 'OVERWRITE', existingWeekEntry: existing, copyNote: false })
      ).toEqual({
        busySlots: ['0-19', '2-20'],
        note: 'Bận tiệc cưới T6',
        copied: true,
      });

      expect(
        copyFixedSlotsForMember(fixed, { mode: 'MERGE_UNION', existingWeekEntry: existing, copyNote: true })
      ).toEqual({
        busySlots: ['0-19', '2-20', '4-19'],
        note: 'Lịch học tối',
        copied: true,
      });

      expect(
        copyFixedSlotsForMember(fixed, { mode: 'ONLY_IF_NOT_SUBMITTED', existingWeekEntry: existing })
      ).toEqual({
        busySlots: ['4-19'],
        note: 'Bận tiệc cưới T6',
        copied: false,
      });
    });

    it('copyFixedScheduleToWeek KHÔNG tự sinh lịch rỗng cho người chưa có FIXED để bảo toàn bộ đếm submitted', () => {
      const fixedMap: Record<string, MemberScheduleEntry> = {
        m1: makeScheduleEntry('m1', ['0-19', '0-20'], 'FIXED', 'Ca tối T2'),
        m2: makeScheduleEntry('m2', ['1-19'], 'FIXED', 'Học tiếng Anh'),
      };
      const existingWeekMap: Record<string, MemberScheduleEntry> = {
        m2: makeScheduleEntry('m2', ['3-20'], '2026-W48', 'Tuần này đổi sang T5'),
      };

      const res = copyFixedScheduleToWeek({
        clubCode: 'clb-test',
        targetWeekKey: '2026-W48',
        fixedEntriesByMemberId: fixedMap,
        existingWeekEntriesByMemberId: existingWeekMap,
        activeMemberIds: ['m1', 'm2', 'm3'], // m3 chưa từng nộp FIXED
        overwriteExisting: false,
        copyNotes: true,
        nowIso: '2026-11-24T12:00:00Z',
      });

      expect(res.entriesToUpsert).toHaveLength(1);
      expect(res.entriesToUpsert[0]).toMatchObject({
        clubCode: 'CLB-TEST',
        weekKey: '2026-W48',
        memberId: 'm1',
        busySlots: ['0-19', '0-20'],
        note: 'Ca tối T2',
      });
      expect(res.skippedExistingMemberIds).toEqual(['m2']);
      expect(res.missingFixedMemberIds).toEqual(['m3']);

      // Từ chối nếu chép ngược vào 'FIXED'
      expect(() =>
        copyFixedScheduleToWeek({
          clubCode: 'CLB-TEST',
          targetWeekKey: 'FIXED',
          fixedEntriesByMemberId: fixedMap,
          nowIso: '2026-11-24T12:00:00Z',
        })
      ).toThrow('INVALID_WEEK_KEY');
    });

    it('buildWeeklyScheduleView phản ánh đúng trạng thái khóa tuần của CLB', () => {
      const view = buildWeeklyScheduleView({
        club: { clubCode: 'CLB-TEST', lockedWeeks: ['2026-W48'] },
        weekKey: '2026-W48',
        weekEntries: [makeScheduleEntry('m1', ['0-20', '0-19'], '2026-W48')],
      });
      expect(view.isLocked).toBe(true);
      expect(view.entriesByMemberId.m1.busySlots).toEqual(['0-19', '0-20']);
    });
  });

  describe('3. Heatmap — Edge case 0 người nộp & Chỉ đếm thành viên active đã nộp (submitted)', () => {
    it('xử lý an toàn tuyệt đối khi 0 người nộp lịch (không NaN, không gợi ý ảo)', () => {
      const members = [
        makeMember('m1', 'Người 1'),
        makeMember('m2', 'Người 2'),
        makeMember('m3', 'Người 3'),
        makeMember('m4', 'Người 4'),
        makeMember('m5', 'Người 5'),
      ];

      const heatmap = computeHeatmap({
        members,
        entriesByMemberId: {},
        durationHours: 2,
      });

      expect(heatmap).toHaveLength(119); // 17 cửa sổ/ngày (6h..22h) × 7 ngày
      for (const slot of heatmap) {
        expect(slot.submittedCount).toBe(0);
        expect(slot.totalActiveMembers).toBe(5);
        expect(slot.freeCount).toBe(0);
        expect(slot.partialCount).toBe(0);
        expect(slot.availabilityRatio).toBe(0);
        expect(Number.isNaN(slot.availabilityRatio)).toBe(false);
        expect(slot.meetsMinPlayers).toBe(false);
        expect(slot.unsubmittedMemberIds).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
      }

      expect(rankGoldenSlots(heatmap)).toEqual([]);
      expect(
        suggestTwoShifts({
          heatmapSlots: heatmap,
          members,
          entriesByMemberId: {},
        })
      ).toEqual([]);
    });

    it('chỉ đếm thành viên active đã nộp lịch, loại bỏ thành viên chưa nộp, inactive và bản ghi mồ côi', () => {
      const members = [
        makeMember('m1', 'Active Nộp 1'),
        makeMember('m2', 'Active Nộp 2'),
        makeMember('m3', 'Active Nộp 3'),
        makeMember('m4', 'Active Nộp 4'),
        makeMember('m5', 'Active Nộp 5'),
        makeMember('m6', 'Active Chưa Nộp 6'),
        makeMember('m7', 'Active Chưa Nộp 7'),
        makeMember('m8', 'Inactive Đã Nộp Cũ', { isActive: false }),
      ];

      const entriesByMemberId: Record<string, MemberScheduleEntry> = {
        m1: makeScheduleEntry('m1', []), // Rảnh toàn bộ
        m2: makeScheduleEntry('m2', []),
        m3: makeScheduleEntry('m3', []),
        m4: makeScheduleEntry('m4', []),
        m5: makeScheduleEntry('m5', ['0-19', '0-20']), // Bận T2 19h–21h
        m8: makeScheduleEntry('m8', []), // Inactive -> không được đếm!
        orphan_99: makeScheduleEntry('orphan_99', []), // Mồ côi -> không được đếm!
      };

      const summary = getScheduleSubmissionSummary(members, entriesByMemberId);
      expect(summary.totalActiveCount).toBe(7);
      expect(summary.submittedCount).toBe(5);
      expect(summary.unsubmittedMembers.map((m) => m.id)).toEqual(['m6', 'm7']);

      const heatmap = computeHeatmap({
        members,
        entriesByMemberId,
        durationHours: 2,
        minPlayersPerShift: 4,
      });

      const mon19To21 = heatmap.find((s) => s.dayOfWeek === 0 && s.startHour === 19)!;
      expect(mon19To21.submittedCount).toBe(5);
      expect(mon19To21.totalActiveMembers).toBe(7);
      expect(mon19To21.freeCount).toBe(4);
      expect(mon19To21.fullFreeMemberIds).toEqual(['m1', 'm2', 'm3', 'm4']);
      expect(mon19To21.fullBusyMemberIds).toEqual(['m5']);
      expect(mon19To21.unsubmittedMemberIds).toEqual(['m6', 'm7']);
      // Mẫu số là 5 người đã nộp -> 4/5 = 0.8 (KHÔNG phải 4/7 hay 4/8)
      expect(mon19To21.availabilityRatio).toBeCloseTo(0.8, 5);
      expect(mon19To21.meetsMinPlayers).toBe(true);
    });
  });

  describe('4. Sliding Window cho 1h, 1.5h, 2h, 3h & Tách rõ vào muộn / về sớm', () => {
    it('sinh đúng số lượng cửa sổ trượt và biên kết thúc 24h cho từng mức thời lượng', () => {
      const members = [makeMember('m1', 'M1')];
      const entries = { m1: makeScheduleEntry('m1', []) };

      const h1 = computeHeatmap({ members, entriesByMemberId: entries, durationHours: 1 });
      const h15 = computeHeatmap({ members, entriesByMemberId: entries, durationHours: 1.5 });
      const h2 = computeHeatmap({ members, entriesByMemberId: entries, durationHours: 2 });
      const h3 = computeHeatmap({ members, entriesByMemberId: entries, durationHours: 3 });

      expect(h1).toHaveLength(18 * 7); // 126 (startHour 6..23)
      expect(h15).toHaveLength(17 * 7); // 119 (startHour 6..22 -> endHour tối đa 23.5, quét kíp 22 & 23)
      expect(h2).toHaveLength(17 * 7); // 119 (startHour 6..22 -> endHour tối đa 24)
      expect(h3).toHaveLength(16 * 7); // 112 (startHour 6..21 -> endHour tối đa 24)

      expect(getCoveredSlotKeysForWindow(0, 6, 1.5)).toEqual(['0-6', '0-7']);
      expect(getCoveredSlotKeysForWindow(0, 6, 2)).toEqual(['0-6', '0-7']);
      expect(getCoveredSlotKeysForWindow(0, 6, 3)).toEqual(['0-6', '0-7', '0-8']);
      expect(getCoveredSlotKeysForWindow(0, 22, 1.5)).toEqual(['0-22', '0-23']);
      expect(getCoveredSlotKeysForWindow(0, 23, 1.5)).toBeNull();
      expect(getCoveredSlotKeysForWindow(0, 21, 3)).toEqual(['0-21', '0-22', '0-23']);
      expect(getCoveredSlotKeysForWindow(0, 22, 3)).toBeNull();
    });

    it('Khung 1.5h quét 2 kíp liền kề, tách rõ Rảnh trọn buổi vs Bận kíp đầu (vào muộn) vs Bận kíp cuối (về sớm)', () => {
      const members = [
        makeMember('free_all', 'Rảnh Trọn Buổi'),
        makeMember('late_in', 'Vào Muộn'),
        makeMember('early_out', 'Về Sớm'),
        makeMember('busy_both', 'Bận Cả Hai'),
        makeMember('not_sub', 'Chưa Nộp'),
      ];

      // Xét Thứ 3 khung 19h–20h30 (quét 2 kíp liền kề '1-19' và '1-20')
      const entriesByMemberId: Record<string, MemberScheduleEntry> = {
        free_all: makeScheduleEntry('free_all', []),
        late_in: makeScheduleEntry('late_in', [makeSlotKey(1, 19)]), // Bận 19h–20h, rảnh 20h–21h
        early_out: makeScheduleEntry('early_out', [makeSlotKey(1, 20)]), // Rảnh 19h–20h, bận 20h–21h
        busy_both: makeScheduleEntry('busy_both', [makeSlotKey(1, 19), makeSlotKey(1, 20)]),
      };

      const heatmap = computeHeatmap({
        members,
        entriesByMemberId,
        durationHours: 1.5,
        minPlayersPerShift: 4,
      });

      const tue19 = heatmap.find((s) => s.dayOfWeek === 1 && s.startHour === 19)!;
      expect(tue19.endHour).toBe(20.5);
      expect(tue19.coveredSlotKeys).toEqual(['1-19', '1-20']);
      expect(tue19.fullFreeMemberIds).toEqual(['free_all']);
      expect(tue19.partialBusyMemberIds).toEqual(['late_in', 'early_out']);
      expect(tue19.lateArrivalMemberIds).toEqual(['late_in']);
      expect(tue19.earlyLeaveMemberIds).toEqual(['early_out']);
      expect(tue19.fullBusyMemberIds).toEqual(['busy_both']);
      expect(tue19.unsubmittedMemberIds).toEqual(['not_sub']);
      expect(tue19.freeCount).toBe(1);
      expect(tue19.partialCount).toBe(2);
      expect(tue19.submittedCount).toBe(4);
      expect(tue19.availabilityRatio).toBe(0.25);
    });

    it('Khung 3h phân biệt chính xác vào muộn, về sớm và bận kíp giữa giờ', () => {
      const members = [
        makeMember('m_late', 'Vào Muộn 20h'),
        makeMember('m_early', 'Về Sớm 21h'),
        makeMember('m_mid', 'Bận Giữa Giờ 20h-21h'),
      ];
      const entriesByMemberId: Record<string, MemberScheduleEntry> = {
        m_late: makeScheduleEntry('m_late', ['2-19']), // Bận [0], rảnh [1,2]
        m_early: makeScheduleEntry('m_early', ['2-21']), // Rảnh [0,1], bận [2]
        m_mid: makeScheduleEntry('m_mid', ['2-20']), // Rảnh [0], bận [1], rảnh [2]
      };

      const heatmap = computeHeatmap({
        members,
        entriesByMemberId,
        durationHours: 3,
      });
      const wed19To22 = heatmap.find((s) => s.dayOfWeek === 2 && s.startHour === 19)!;
      expect(wed19To22.partialBusyMemberIds).toEqual(['m_late', 'm_early', 'm_mid']);
      expect(wed19To22.lateArrivalMemberIds).toEqual(['m_late']);
      expect(wed19To22.earlyLeaveMemberIds).toEqual(['m_early']);
    });
  });

  describe('5. Top Khung Giờ Vàng & Thuật toán Gợi ý chia 2 ca tối ưu (Maximum 2-Set Coverage)', () => {
    it('xếp hạng Top khung giờ vàng ưu tiên freeCount, sau đó partialCount và hỗ trợ khử trùng lặp đè giờ', () => {
      const members = Array.from({ length: 6 }, (_, i) => makeMember(`m${i + 1}`, `M${i + 1}`));
      const allSlots = buildAllSlotKeys();

      const onlyFreeOn = (allowed: ScheduleSlotKey[]): ScheduleSlotKey[] => {
        const allowSet = new Set(allowed);
        return allSlots.filter((k) => !allowSet.has(k));
      };

      const entries: Record<string, MemberScheduleEntry> = {
        // T3 19h–21h có 5 full free + 1 partial; T5 19h–21h có 5 full free + 0 partial
        m1: makeScheduleEntry('m1', onlyFreeOn(['1-19', '1-20', '1-21', '3-19', '3-20'])),
        m2: makeScheduleEntry('m2', onlyFreeOn(['1-19', '1-20', '1-21', '3-19', '3-20'])),
        m3: makeScheduleEntry('m3', onlyFreeOn(['1-19', '1-20', '1-21', '3-19', '3-20'])),
        m4: makeScheduleEntry('m4', onlyFreeOn(['1-19', '1-20', '1-21', '3-19', '3-20'])),
        m5: makeScheduleEntry('m5', onlyFreeOn(['1-19', '1-20', '3-19', '3-20'])),
        m6: makeScheduleEntry('m6', onlyFreeOn(['1-20'])), // Partial trên T3 19h–21h (vào muộn 20h)
      };

      const heatmap = computeHeatmap({ members, entriesByMemberId: entries, durationHours: 2 });
      const top = rankGoldenSlots(heatmap, { limit: 3, deduplicateOverlapping: true });

      expect(top).toHaveLength(2);
      expect(top[0].dayOfWeek).toBe(1);
      expect(top[0].startHour).toBe(19);
      expect(top[0].freeCount).toBe(5);
      expect(top[0].partialCount).toBe(1);

      expect(top[1].dayOfWeek).toBe(3);
      expect(top[1].startHour).toBe(19);
      expect(top[1].freeCount).toBe(5);
      expect(top[1].partialCount).toBe(0);
    });

    it('tìm đúng nghiệm tối ưu toàn cục Maximum 2-Set Coverage ngay cả trong bẫy tham lam (Greedy Trap)', () => {
      // 10 thành viên đã nộp:
      // - Ca W1 (T2 19-21h): 6 người rảnh {m1..m6}
      // - Ca W2 (T4 19-21h): 5 người rảnh {m1, m2, m3, m7, m8}
      // - Ca W3 (T6 19-21h): 5 người rảnh {m4, m5, m6, m9, m10}
      // Thuật toán tham lam chọn W1 trước sẽ chỉ đạt tối đa 8/10 người.
      // Nghiệm tối ưu toàn cục (W2 + W3) phủ 10/10 = 100% thành viên và mỗi ca đều >= 4 người (5 người/ca)!
      const members = Array.from({ length: 10 }, (_, i) => makeMember(`m${i + 1}`, `M${i + 1}`));
      const allSlots = buildAllSlotKeys();
      const onlyFreeOn = (allowed: ScheduleSlotKey[]): ScheduleSlotKey[] => {
        const allowSet = new Set(allowed);
        return allSlots.filter((k) => !allowSet.has(k));
      };

      const w1: ScheduleSlotKey[] = ['0-19', '0-20'];
      const w2: ScheduleSlotKey[] = ['2-19', '2-20'];
      const w3: ScheduleSlotKey[] = ['4-19', '4-20'];

      const entries: Record<string, MemberScheduleEntry> = {
        m1: makeScheduleEntry('m1', onlyFreeOn([...w1, ...w2])),
        m2: makeScheduleEntry('m2', onlyFreeOn([...w1, ...w2])),
        m3: makeScheduleEntry('m3', onlyFreeOn([...w1, ...w2])),
        m4: makeScheduleEntry('m4', onlyFreeOn([...w1, ...w3])),
        m5: makeScheduleEntry('m5', onlyFreeOn([...w1, ...w3])),
        m6: makeScheduleEntry('m6', onlyFreeOn([...w1, ...w3])),
        m7: makeScheduleEntry('m7', onlyFreeOn(w2)),
        m8: makeScheduleEntry('m8', onlyFreeOn(w2)),
        m9: makeScheduleEntry('m9', onlyFreeOn(w3)),
        m10: makeScheduleEntry('m10', onlyFreeOn(w3)),
      };

      const heatmap = computeHeatmap({
        members,
        entriesByMemberId: entries,
        durationHours: 2,
        minPlayersPerShift: 4,
      });

      const suggestions = suggestTwoShifts({
        heatmapSlots: heatmap,
        members,
        entriesByMemberId: entries,
        minPlayersPerShift: 4,
      });

      expect(suggestions.length).toBeGreaterThan(0);
      const best = suggestions[0];
      expect(best.shiftA.slot.dayOfWeek).toBe(2); // T4 19h–21h
      expect(best.shiftA.slot.startHour).toBe(19);
      expect(best.shiftB.slot.dayOfWeek).toBe(4); // T6 19h–21h
      expect(best.shiftB.slot.startHour).toBe(19);
      expect(best.coveredMemberIds).toHaveLength(10);
      expect(best.overlapMemberIds).toEqual([]);
      expect(best.uncoveredMemberIds).toEqual([]);
      expect(best.coverageRatio).toBe(1);

      // Kiểm chứng chia 2 ca có ca sáng sớm 6h–8h (T7 06:00–08:00) + ca tối 19h–21h (T3 19:00–21:00)
      const earlyAndEveningEntries: Record<string, MemberScheduleEntry> = {
        m1: makeScheduleEntry('m1', onlyFreeOn(['5-6', '5-7'])),
        m2: makeScheduleEntry('m2', onlyFreeOn(['5-6', '5-7'])),
        m3: makeScheduleEntry('m3', onlyFreeOn(['5-6', '5-7'])),
        m4: makeScheduleEntry('m4', onlyFreeOn(['5-6', '5-7'])),
        m5: makeScheduleEntry('m5', onlyFreeOn(['1-19', '1-20'])),
        m6: makeScheduleEntry('m6', onlyFreeOn(['1-19', '1-20'])),
        m7: makeScheduleEntry('m7', onlyFreeOn(['1-19', '1-20'])),
        m8: makeScheduleEntry('m8', onlyFreeOn(['1-19', '1-20'])),
      };
      const earlyMembers = members.slice(0, 8);
      const earlyHeatmap = computeHeatmap({
        members: earlyMembers,
        entriesByMemberId: earlyAndEveningEntries,
        durationHours: 2,
        minPlayersPerShift: 4,
      });
      const earlySplit = suggestTwoShifts({
        heatmapSlots: earlyHeatmap,
        members: earlyMembers,
        entriesByMemberId: earlyAndEveningEntries,
        minPlayersPerShift: 4,
      });
      expect(earlySplit).toHaveLength(1);
      expect(earlySplit[0].shiftA.slot).toMatchObject({ dayOfWeek: 1, startHour: 19, endHour: 21 });
      expect(earlySplit[0].shiftB.slot).toMatchObject({ dayOfWeek: 5, startHour: 6, endHour: 8 });
      expect(earlySplit[0].coverageRatio).toBe(1);
    });

    it('Edge case: Chia 2 ca không đủ 4 người ở ca thứ 2 hoặc 2 cửa sổ đè giờ nhau -> trả về mảng rỗng []', () => {
      const members = Array.from({ length: 7 }, (_, i) => makeMember(`m${i + 1}`, `M${i + 1}`));
      const allSlots = buildAllSlotKeys();
      const onlyFreeOn = (allowed: ScheduleSlotKey[]): ScheduleSlotKey[] => {
        const allowSet = new Set(allowed);
        return allSlots.filter((k) => !allowSet.has(k));
      };

      // Nhóm A (4 người) rảnh T3 18h–21h (tạo ra 2 cửa sổ 2h đè nhau 18-20 và 19-21)
      // Nhóm B (CHỈ 3 người < 4) rảnh T5 19h–21h
      const entries: Record<string, MemberScheduleEntry> = {
        m1: makeScheduleEntry('m1', onlyFreeOn(['1-18', '1-19', '1-20'])),
        m2: makeScheduleEntry('m2', onlyFreeOn(['1-18', '1-19', '1-20'])),
        m3: makeScheduleEntry('m3', onlyFreeOn(['1-18', '1-19', '1-20'])),
        m4: makeScheduleEntry('m4', onlyFreeOn(['1-18', '1-19', '1-20'])),
        m5: makeScheduleEntry('m5', onlyFreeOn(['3-19', '3-20'])),
        m6: makeScheduleEntry('m6', onlyFreeOn(['3-19', '3-20'])),
        m7: makeScheduleEntry('m7', onlyFreeOn(['3-19', '3-20'])),
      };

      const heatmap = computeHeatmap({
        members,
        entriesByMemberId: entries,
        durationHours: 2,
        minPlayersPerShift: 4,
      });

      // Xác nhận 2 cửa sổ 18-20 và 19-21 cùng ngày bị phát hiện đè giờ
      const tue18 = heatmap.find((s) => s.dayOfWeek === 1 && s.startHour === 18)!;
      const tue19 = heatmap.find((s) => s.dayOfWeek === 1 && s.startHour === 19)!;
      expect(tue18.freeCount).toBe(4);
      expect(tue19.freeCount).toBe(4);
      expect(doHeatmapSlotsOverlap(tue18, tue19)).toBe(true);

      // Ca T5 chỉ có 3 người (< 4) và T3 chỉ có 2 cửa sổ đè nhau -> KHÔNG thể chia 2 ca >= 4 người!
      const suggestions = suggestTwoShifts({
        heatmapSlots: heatmap,
        members,
        entriesByMemberId: entries,
        minPlayersPerShift: 4,
      });
      expect(suggestions).toEqual([]);
    });

    it('Rule 1 Invariant: Toàn bộ engine thuần túy không gọi Date.now() hay Math.random()', () => {
      const nowSpy = vi.spyOn(Date, 'now');
      const randSpy = vi.spyOn(Math, 'random');

      try {
        const members = Array.from({ length: 8 }, (_, i) => makeMember(`p${i}`, `P${i}`));
        const entries: Record<string, MemberScheduleEntry> = {};
        for (const m of members) {
          entries[m.id] = makeScheduleEntry(m.id, []);
        }

        const week = getIsoWeekKeyFromDate(new Date('2026-11-26T10:00:00Z'));
        expect(week).toBe('2026-W48');

        const heatmap = computeHeatmap({
          members,
          entriesByMemberId: entries,
          durationHours: 1.5,
        });
        const top = rankGoldenSlots(heatmap);
        const shifts = suggestTwoShifts({
          heatmapSlots: heatmap,
          members,
          entriesByMemberId: entries,
          allowRedundantPairs: true,
        });

        expect(top.length).toBeGreaterThan(0);
        expect(shifts.length).toBeGreaterThan(0);
        expect(nowSpy).toHaveBeenCalledTimes(0);
        expect(randSpy).toHaveBeenCalledTimes(0);
      } finally {
        nowSpy.mockRestore();
        randSpy.mockRestore();
      }
    });

    it('chặn khóa kíp/tuần chứa khoảng trắng thừa, Date hỏng và tham số NaN', () => {
      // Không cho phép ' FIXED ' lọt qua isIsoWeekKey hay copyFixedScheduleToWeek
      expect(isValidWeekKey(' FIXED ')).toBe(false);
      expect(isIsoWeekKey(' FIXED ')).toBe(false);
      expect(isValidWeekKey(' 2026-W48 ')).toBe(false);
      expect(isIsoWeekKey(' 2026-W48 ')).toBe(false);
      expect(() =>
        copyFixedScheduleToWeek({
          clubCode: 'CLB-TEST',
          targetWeekKey: ' FIXED ' as unknown as WeekKey,
          fixedEntriesByMemberId: { m1: makeScheduleEntry('m1', ['0-19'], 'FIXED') },
          nowIso: '2026-11-26T00:00:00Z',
        })
      ).toThrow('INVALID_WEEK_KEY');

      // Không cho phép ' 0-7 ' lọt qua isValidSlotKey hay tạo phần tử lỗi trong toggleBusySlot
      expect(isValidSlotKey(' 0-7 ')).toBe(false);
      expect(toggleBusySlot(['0-7'], ' 0-7 ' as unknown as ScheduleSlotKey)).toEqual(['0-7']);
      expect(normalizeBusySlots([' 0-7 ', '0-7'])).toEqual(['0-7']);

      // Date không hợp lệ phải ném lỗi thay vì trả về 'NaN-WNaN'
      expect(() => getIsoWeekKeyFromDate(new Date('invalid-date'))).toThrow('INVALID_DATE');

      // minPlayersPerShift = NaN và trùng member.id không làm hỏng kết quả Heatmap / chia 2 ca
      const dupMembers = [
        makeMember('m1', 'M1'),
        makeMember('m1', 'M1 Bản Sao'),
        makeMember('m2', 'M2'),
        makeMember('m3', 'M3'),
        makeMember('m4', 'M4'),
      ];
      const entries: Record<string, MemberScheduleEntry> = {
        m1: makeScheduleEntry('m1', []),
        m2: makeScheduleEntry('m2', []),
        m3: makeScheduleEntry('m3', []),
        m4: makeScheduleEntry('m4', []),
      };
      const heatmap = computeHeatmap({
        members: dupMembers,
        entriesByMemberId: entries,
        durationHours: 2,
        minPlayersPerShift: Number.NaN,
      });
      expect(heatmap[0].submittedCount).toBe(4);
      expect(heatmap[0].freeCount).toBe(4);
      expect(heatmap[0].meetsMinPlayers).toBe(true);

      const shifts = suggestTwoShifts({
        heatmapSlots: heatmap,
        members: dupMembers,
        entriesByMemberId: entries,
        minPlayersPerShift: Number.NaN,
        limit: Number.NaN,
        allowRedundantPairs: true,
      });
      expect(shifts.length).toBe(5);
    });
  });

  describe('6. Stage B — Tie-breaker giờ vàng, đa dạng hóa theo ngày & chia 2 ca không dư thừa', () => {
    const onlyFreeOn = (allowed: ScheduleSlotKey[]): ScheduleSlotKey[] => {
      const allowSet = new Set(allowed);
      return buildAllSlotKeys().filter((k) => !allowSet.has(k));
    };
    const build = (
      freeByMember: Record<string, ScheduleSlotKey[]>,
      durationHours: 1 | 1.5 | 2 | 3 = 1,
      minPlayersPerShift = 2
    ) => {
      const members = Object.keys(freeByMember).map((id) => makeMember(id, id.toUpperCase()));
      const entries: Record<string, MemberScheduleEntry> = {};
      for (const [id, free] of Object.entries(freeByMember)) {
        entries[id] = makeScheduleEntry(id, onlyFreeOn(free));
      }
      const heatmap = computeHeatmap({ members, entriesByMemberId: entries, durationHours, minPlayersPerShift });
      return { members, entries, heatmap, minPlayersPerShift };
    };

    it('phân nhóm buổi và độ ưu tiên: 17h–22h > chiều > sáng', () => {
      expect(getTimeOfDayBucket(6)).toBe('MORNING');
      expect(getTimeOfDayBucket(12)).toBe('AFTERNOON');
      expect(getTimeOfDayBucket(17)).toBe('EVENING');
      expect(getTimePriority(19)).toBeGreaterThan(getTimePriority(14));
      expect(getTimePriority(14)).toBeGreaterThan(getTimePriority(7));
      expect(getTimePriority(7)).toBeGreaterThan(getTimePriority(23));
    });

    it('Top khung giờ vàng: đồng điểm thì ưu tiên tối > chiều > sáng', () => {
      const free: ScheduleSlotKey[] = ['3-7', '1-14', '5-19'];
      const { heatmap } = build({ a: free, b: free, c: free });
      const top = rankGoldenSlots(heatmap, { limit: 3 });
      expect(top.map((s) => s.startHour)).toEqual([19, 14, 7]);
    });

    it('Top 5 mặc định (diversifyByDay): trải đều các ngày, tối đa 2 khung không gối/ngày', () => {
      // Thứ 2 rảnh dài 17h–22h (nhiều cửa sổ dính chùm), thêm T3, T4, T5 mỗi ngày một khung 19h
      const monday: ScheduleSlotKey[] = ['0-17', '0-18', '0-19', '0-20', '0-21'];
      const free: ScheduleSlotKey[] = [...monday, '1-19', '2-19', '3-19'];
      const { heatmap } = build({ a: free, b: free, c: free }, 1);

      const clumped = rankGoldenSlots(heatmap, { limit: 5 });
      expect(new Set(clumped.map((s) => s.dayOfWeek)).size).toBe(1); // hành vi cũ: dính chùm 1 ngày

      const diversified = rankGoldenSlots(heatmap, { limit: 5, diversifyByDay: true });
      expect(diversified).toHaveLength(5);
      expect(new Set(diversified.map((s) => s.dayOfWeek))).toEqual(new Set([0, 1, 2, 3]));
      const perDay = new Map<number, number>();
      for (const s of diversified) perDay.set(s.dayOfWeek, (perDay.get(s.dayOfWeek) ?? 0) + 1);
      expect(Math.max(...perDay.values())).toBeLessThanOrEqual(2);
      for (let i = 0; i < diversified.length; i++) {
        for (let j = i + 1; j < diversified.length; j++) {
          expect(doHeatmapSlotsOverlap(diversified[i], diversified[j])).toBe(false);
        }
      }
    });

    it('findFullCoverageSlot: nhận diện khung phủ 100% và trả null khi không có', () => {
      const all = build({ a: ['0-19'], b: ['0-19'], c: ['0-19'] });
      expect(findFullCoverageSlot(all.heatmap)).toMatchObject({ dayOfWeek: 0, startHour: 19, freeCount: 3 });

      const partial = build({ a: ['0-19'], b: ['0-19'], c: ['1-19'] });
      expect(findFullCoverageSlot(partial.heatmap)).toBeNull();
      expect(findFullCoverageSlot([])).toBeNull();
    });

    it('Chia 2 ca: loại cặp mà 1 ca phủ trọn ca kia (union == max)', () => {
      // Ca T2 19h: a,b,c,d ; ca T3 19h: a,b (tập con) -> vô nghĩa, phải bị loại
      const { members, entries, heatmap, minPlayersPerShift } = build({
        a: ['0-19', '1-19'],
        b: ['0-19', '1-19'],
        c: ['0-19'],
        d: ['0-19'],
      });
      const sug = suggestTwoShifts({ heatmapSlots: heatmap, members, entriesByMemberId: entries, minPlayersPerShift });
      expect(sug).toEqual([]);

      const redundant = suggestTwoShifts({
        heatmapSlots: heatmap,
        members,
        entriesByMemberId: entries,
        minPlayersPerShift,
        allowRedundantPairs: true,
        requireDifferentDays: true,
      });
      expect(redundant.length).toBeGreaterThan(0);
    });

    it('Chia 2 ca: mọi gợi ý có union > max và ưu tiên cặp ít trùng người hơn', () => {
      // X={a,b,c} ; Y={c,d,e} (trùng c) ; Z={d,e,f} (không trùng X) -> X+Z phủ 6, trùng 0
      const { members, entries, heatmap, minPlayersPerShift } = build({
        a: ['0-19'],
        b: ['0-19'],
        c: ['0-19', '1-19'],
        d: ['1-19', '2-19'],
        e: ['1-19', '2-19'],
        f: ['2-19'],
      }, 1, 3);
      const sug = suggestTwoShifts({ heatmapSlots: heatmap, members, entriesByMemberId: entries, minPlayersPerShift });
      expect(sug.length).toBeGreaterThan(0);
      for (const s of sug) {
        const max = Math.max(s.shiftA.assignedMemberIds.length, s.shiftB.assignedMemberIds.length);
        expect(s.coveredMemberIds.length).toBeGreaterThan(max);
      }
      expect(sug[0].coveredMemberIds).toHaveLength(6);
      expect(sug[0].overlapMemberIds).toEqual([]);
    });

    it('Chia 2 ca: hòa điểm thì ưu tiên ca tối 19h hơn ca sáng 6h', () => {
      // Hai nhóm tách biệt {a,b} và {c,d}; nhóm cd có phương án sáng 6h (T2) hoặc tối 19h (T3)
      const { members, entries, heatmap, minPlayersPerShift } = build({
        a: ['4-19'],
        b: ['4-19'],
        c: ['0-6', '1-19'],
        d: ['0-6', '1-19'],
      });
      const sug = suggestTwoShifts({ heatmapSlots: heatmap, members, entriesByMemberId: entries, minPlayersPerShift });
      expect(sug.length).toBeGreaterThanOrEqual(2);
      const hours = [sug[0].shiftA.slot.startHour, sug[0].shiftB.slot.startHour];
      expect(hours).toEqual([19, 19]);
    });
  });

  describe('7. Stage E — Kế thừa ảo lịch FIXED sang tuần cụ thể', () => {
    const m1 = makeMember('m1', 'An');
    const m2 = makeMember('m2', 'Bình');
    const m3 = makeMember('m3', 'Chi');
    const inactive = makeMember('m4', 'Dũng', { isActive: false });
    const fixedMap = {
      m1: makeScheduleEntry('m1', ['0-19', '1-19'], 'FIXED', 'cố định'),
      m2: makeScheduleEntry('m2', ['2-20'], 'FIXED'),
      m4: makeScheduleEntry('m4', ['3-20'], 'FIXED'),
    };

    it('thành viên active chưa có dòng tuần nhưng có FIXED → dùng FIXED ảo; người không có FIXED không bị bịa lịch', () => {
      const result = resolveEffectiveWeekEntries({
        weekKey: '2026-W49',
        weekEntriesByMemberId: {},
        fixedEntriesByMemberId: fixedMap,
        activeMemberIds: [m1.id, m2.id, m3.id],
      });
      expect(Object.keys(result).sort()).toEqual(['m1', 'm2']);
      expect(result.m1.busySlots).toEqual(['0-19', '1-19']);
      expect(result.m1.weekKey).toBe('2026-W49');
      expect(isInheritedFixedEntry(result.m1)).toBe(true);

      const summary = getScheduleSubmissionSummary([m1, m2, m3, inactive], result);
      expect(summary.submittedCount).toBe(2);
      expect(summary.totalActiveCount).toBe(3);
    });

    it('dòng riêng của tuần ghi đè FIXED (không ảnh hưởng FIXED) và không bị gắn cờ kế thừa', () => {
      const own = makeScheduleEntry('m1', ['4-19'], '2026-W49');
      const result = resolveEffectiveWeekEntries({
        weekKey: '2026-W49',
        weekEntriesByMemberId: { m1: own },
        fixedEntriesByMemberId: fixedMap,
        activeMemberIds: [m1.id, m2.id],
      });
      expect(result.m1).toBe(own);
      expect(isInheritedFixedEntry(result.m1)).toBe(false);
      expect(result.m2.busySlots).toEqual(['2-20']);
      expect(fixedMap.m1.busySlots).toEqual(['0-19', '1-19']);
    });

    it('thành viên inactive không kế thừa; weekKey FIXED trả nguyên bản ghi; Heatmap tính cả bản ghi kế thừa', () => {
      const inactiveResult = resolveEffectiveWeekEntries({
        weekKey: '2026-W49',
        weekEntriesByMemberId: {},
        fixedEntriesByMemberId: fixedMap,
        activeMemberIds: [m1.id],
      });
      expect(inactiveResult.m4).toBeUndefined();

      const raw = {};
      expect(
        resolveEffectiveWeekEntries({
          weekKey: 'FIXED',
          weekEntriesByMemberId: raw,
          fixedEntriesByMemberId: fixedMap,
          activeMemberIds: [m1.id],
        })
      ).toBe(raw);

      const entries = resolveEffectiveWeekEntries({
        weekKey: '2026-W49',
        weekEntriesByMemberId: {},
        fixedEntriesByMemberId: fixedMap,
        activeMemberIds: [m1.id, m2.id],
      });
      const heatmap = computeHeatmap({
        members: [m1, m2],
        entriesByMemberId: entries,
        durationHours: 1,
      });
      const slot = heatmap.find((s) => s.dayOfWeek === 0 && s.startHour === 19);
      expect(slot?.submittedCount).toBe(2);
      expect(slot?.fullFreeMemberIds).toEqual(['m2']);
    });
  });

  describe('8. Stage F — suggestWeeklySessions (2 buổi / 3 buổi khác ngày, minPlayers = 4)', () => {
    const onlyFreeOn = (allowed: ScheduleSlotKey[]): ScheduleSlotKey[] => {
      const allowSet = new Set(allowed);
      return buildAllSlotKeys().filter((k) => !allowSet.has(k));
    };

    const buildFreeHeatmap = (
      freeByMember: Record<string, ScheduleSlotKey[]>,
      durationHours: 1 | 1.5 | 2 | 3 = 2
    ) => {
      const members = Object.keys(freeByMember).map((id) => makeMember(id, id.toUpperCase()));
      const entries: Record<string, MemberScheduleEntry> = {};
      for (const [id, free] of Object.entries(freeByMember)) {
        entries[id] = makeScheduleEntry(id, onlyFreeOn(free));
      }
      return computeHeatmap({
        members,
        entriesByMemberId: entries,
        durationHours,
        minPlayersPerShift: MIN_SESSION_PLAYERS,
      });
    };

    it('trả về trạng thái INSUFFICIENT_PLAYERS khi < 4 người hoặc không đủ số ngày đạt >= 4 người', () => {
      expect(MIN_SESSION_PLAYERS).toBe(4);

      // 3 người rảnh trọn tuần (< 4) -> thiếu người cho cả 2 buổi và 3 buổi
      const members3 = [makeMember('m1', 'M1'), makeMember('m2', 'M2'), makeMember('m3', 'M3')];
      const entries3 = {
        m1: makeScheduleEntry('m1', []),
        m2: makeScheduleEntry('m2', []),
        m3: makeScheduleEntry('m3', []),
      };
      const heatmap3 = computeHeatmap({ members: members3, entriesByMemberId: entries3, durationHours: 2 });

      const res2Under = suggestWeeklySessions(heatmap3, 2);
      expect(res2Under).toEqual({
        status: 'INSUFFICIENT_PLAYERS',
        sessionCount: 2,
        minPlayers: 4,
        sessions: [],
        uniqueMemberIds: [],
        unionCount: 0,
        totalParticipations: 0,
      });

      const res3Under = suggestWeeklySessions(heatmap3, 3);
      expect(res3Under.status).toBe('INSUFFICIENT_PLAYERS');
      expect(res3Under.sessions).toEqual([]);

      // Có 4 người nhưng chỉ rảnh duy nhất Thứ 3 (nhiều khung giờ trong cùng T3) -> không đủ 2 ngày khác nhau!
      const onlyTueSlots: ScheduleSlotKey[] = ['1-18', '1-19', '1-20', '1-21'];
      const heatmapOneDay = buildFreeHeatmap({
        m1: onlyTueSlots,
        m2: onlyTueSlots,
        m3: onlyTueSlots,
        m4: onlyTueSlots,
      });
      expect(suggestWeeklySessions(heatmapOneDay, 2).status).toBe('INSUFFICIENT_PLAYERS');

      // Có đúng 2 ngày đạt >= 4 người (T3 & T6) -> đủ cho 2 buổi nhưng thiếu cho 3 buổi
      const twoDaysSlots: ScheduleSlotKey[] = ['1-19', '1-20', '4-19', '4-20'];
      const heatmapTwoDays = buildFreeHeatmap({
        m1: twoDaysSlots,
        m2: twoDaysSlots,
        m3: twoDaysSlots,
        m4: twoDaysSlots,
      });
      const ok2 = suggestWeeklySessions(heatmapTwoDays, 2);
      expect(ok2.status).toBe('OK');
      expect(ok2.sessions).toHaveLength(2);
      expect(ok2.sessions.map((s) => s.dayOfWeek)).toEqual([1, 4]);

      const insufficient3 = suggestWeeklySessions(heatmapTwoDays, 3);
      expect(insufficient3.status).toBe('INSUFFICIENT_PLAYERS');
      expect(insufficient3.sessions).toEqual([]);
    });

    it('luôn gợi ý đủ 2 buổi và 3 buổi khác ngày kể cả khi cả nhóm đã có khung rảnh chung 100%, ưu tiên cách đều ngày', () => {
      const nowSpy = vi.spyOn(Date, 'now');
      const randSpy = vi.spyOn(Math, 'random');

      try {
        const members = Array.from({ length: 6 }, (_, i) => makeMember(`m${i + 1}`, `M${i + 1}`));
        const entries: Record<string, MemberScheduleEntry> = {};
        for (const m of members) {
          entries[m.id] = makeScheduleEntry(m.id, []); // Rảnh 100% cả tuần
        }
        const heatmap = computeHeatmap({ members, entriesByMemberId: entries, durationHours: 2 });

        const sug2 = suggestWeeklySessions(heatmap, 2);
        expect(sug2.status).toBe('OK');
        expect(sug2.sessions).toHaveLength(2);
        expect(new Set(sug2.sessions.map((s) => s.dayOfWeek)).size).toBe(2);
        expect(sug2.unionCount).toBe(6);
        expect(sug2.totalParticipations).toBe(12);
        // Cả 2 buổi đều chọn khung giờ vàng 17h–22h và cách đều 3–4 ngày (T2 & T6 -> [0, 4])
        for (const s of sug2.sessions) {
          expect(s.startHour).toBeGreaterThanOrEqual(17);
          expect(s.startHour).toBeLessThan(22);
        }
        expect(sug2.sessions[1].dayOfWeek - sug2.sessions[0].dayOfWeek).toBeGreaterThanOrEqual(3);

        const sug3 = suggestWeeklySessions(heatmap, 3);
        expect(sug3.status).toBe('OK');
        expect(sug3.sessions).toHaveLength(3);
        expect(new Set(sug3.sessions.map((s) => s.dayOfWeek)).size).toBe(3);
        expect(sug3.unionCount).toBe(6);
        expect(sug3.totalParticipations).toBe(18);
        // Cách đều chuẩn T2 · T4 · T6 ([0, 2, 4]), không có 2 ngày liên tiếp
        expect(sug3.sessions.map((s) => s.dayOfWeek)).toEqual([0, 2, 4]);

        expect(nowSpy).toHaveBeenCalledTimes(0);
        expect(randSpy).toHaveBeenCalledTimes(0);
      } finally {
        nowSpy.mockRestore();
        randSpy.mockRestore();
      }
    });

    it('chấm điểm đúng thứ tự ưu tiên: (1) union > (2) sum > (3) giờ vàng 17h–22h > chiều 13h–17h > sáng 6h–12h > (4) tránh 2 ngày liên tiếp', () => {
      // Kiểm chứng bậc giờ: 17h–22h > 13h–17h > 6h–12h
      expect(getWeeklySessionTimePriority(19)).toBeGreaterThan(getWeeklySessionTimePriority(14));
      expect(getWeeklySessionTimePriority(14)).toBeGreaterThan(getWeeklySessionTimePriority(8));
      expect(getWeeklySessionTimePriority(8)).toBeGreaterThan(getWeeklySessionTimePriority(22));

      // A. (1) union thắng (2) sum:
      // - T2 19h {m1..m5} (5) + T5 19h {m1..m5} (5) -> union = 5, sum = 10
      // - T2 19h + T6 19h {m4,m5,m7,m8} -> union = 7, sum = 9
      // - T3 19h {m1,m2,m3,m6} (4) + T6 19h {m4,m5,m7,m8} (4) -> union = 8, sum = 8 => PHẢI THẮNG!
      const hmUnionVsSum = buildFreeHeatmap(
        {
          m1: ['0-19', '3-19', '1-19'],
          m2: ['0-19', '3-19', '1-19'],
          m3: ['0-19', '3-19', '1-19'],
          m4: ['0-19', '3-19', '4-19'],
          m5: ['0-19', '3-19', '4-19'],
          m6: ['1-19'],
          m7: ['4-19'],
          m8: ['4-19'],
        },
        1
      );
      const bestUnion = suggestWeeklySessions(hmUnionVsSum, 2);
      expect(bestUnion.status).toBe('OK');
      expect(bestUnion.unionCount).toBe(8);
      expect(bestUnion.totalParticipations).toBe(8);
      expect(bestUnion.sessions.map((s) => s.dayOfWeek)).toEqual([1, 4]);

      // B. (2) sum thắng (3) giờ vàng khi cùng union = 6:
      // - T2 sáng 8h có 6 người {m1..m6} + T5 sáng 8h có 6 người {m1..m6} -> union = 6, sum = 12
      // - T3 tối 19h có 4 người {m1..m4} + T6 tối 19h có 4 người {m3..m6} -> union = 6, sum = 8
      const hmSumVsTime = buildFreeHeatmap(
        {
          m1: ['0-8', '3-8', '1-19'],
          m2: ['0-8', '3-8', '1-19'],
          m3: ['0-8', '3-8', '1-19', '4-19'],
          m4: ['0-8', '3-8', '1-19', '4-19'],
          m5: ['0-8', '3-8', '4-19'],
          m6: ['0-8', '3-8', '4-19'],
        },
        1
      );
      const bestSum = suggestWeeklySessions(hmSumVsTime, 2);
      expect(bestSum.unionCount).toBe(6);
      expect(bestSum.totalParticipations).toBe(12);
      expect(bestSum.sessions.map((s) => `${s.dayOfWeek}-${s.startHour}`)).toEqual(['0-8', '3-8']);

      // C. (3) Giờ vàng 17h–22h > chiều 13h–17h > sáng 6h–12h khi hòa union & sum:
      const sameSlots: ScheduleSlotKey[] = ['0-7', '0-14', '0-19', '3-7', '3-14', '3-19'];
      const hmTime = buildFreeHeatmap(
        { m1: sameSlots, m2: sameSlots, m3: sameSlots, m4: sameSlots },
        1
      );
      const bestTime = suggestWeeklySessions(hmTime, 2);
      expect(bestTime.sessions.map((s) => `${s.dayOfWeek}-${s.startHour}`)).toEqual([
        '0-19',
        '3-19',
      ]);

      // D. (4) Tránh 2 ngày liên tiếp khi hòa union, sum & bậc giờ:
      // Chỉ mở T2 (0), T3 (1), CN (6) cùng giờ 19h cho 4 người -> chọn [T2, CN] hoặc [T3, CN], KHÔNG chọn [T2, T3]
      const spacingSlots: ScheduleSlotKey[] = ['0-19', '1-19', '6-19'];
      const hmSpacing = buildFreeHeatmap(
        { m1: spacingSlots, m2: spacingSlots, m3: spacingSlots, m4: spacingSlots },
        1
      );
      const bestSpacing = suggestWeeklySessions(hmSpacing, 2);
      expect(bestSpacing.sessions.map((s) => s.dayOfWeek)).toEqual([1, 6]);
    });
  });
});
