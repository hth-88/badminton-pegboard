import React, { useMemo, useState } from 'react';
import {
  CalendarCheck2,
  ChevronDown,
  ChevronUp,
  Clock,
  Users,
} from 'lucide-react';
import {
  formatHourPoint,
  formatWindowLabel,
  MIN_SESSION_PLAYERS,
  suggestWeeklySessions,
} from '../../engine/scheduleEngine';
import type { useClubSchedule } from '../../hooks/useClubSchedule';
import {
  DAY_LABELS_VI,
  SCHEDULE_DAYS,
  SESSION_DURATION_OPTIONS,
  type DayOfWeek,
  type HeatmapSlot,
  type ResolvedUiPermissions,
  type ScheduleHour,
} from '../../types/schedule';
import { StatusPill } from '../ui/Primitives';
import {
  formatWeekKeyDisplay,
  getHeatmapIntensityTier,
  getVisibleScheduleHours,
} from './scheduleUiHelpers';

export interface ScheduleHeatmapProps {
  schedule: ReturnType<typeof useClubSchedule>;
  uiPermissions?: ResolvedUiPermissions;
  onSelectHeatmapSlot: (
    slot: HeatmapSlot,
    preselectedMemberIds?: readonly string[],
    shiftLabel?: string
  ) => void;
}

export const ScheduleHeatmap: React.FC<ScheduleHeatmapProps> = ({
  schedule,
  uiPermissions,
  onSelectHeatmapSlot,
}) => {
  const {
    weekKey,
    durationHours,
    submissionSummary,
    heatmapSlots,
    isHost,
    setDurationHours,
  } = schedule;

  const canFinalize = uiPermissions ? uiPermissions.canFinalizeBookingAndRooms : isHost;

  const [showUnsubmittedList, setShowUnsubmittedList] = useState(false);
  const [selectedSessionCount, setSelectedSessionCount] = useState<2 | 3 | null>(null);

  const sessionSuggestion = useMemo(() => {
    if (selectedSessionCount === null) return null;
    return suggestWeeklySessions(heatmapSlots, selectedSessionCount, MIN_SESSION_PLAYERS);
  }, [heatmapSlots, selectedSessionCount]);

  const weekDisplay = useMemo(() => formatWeekKeyDisplay(weekKey), [weekKey]);

  // Ánh xạ O(1) theo `${dayOfWeek}-${startHour}`
  const slotMap = useMemo(() => {
    const map = new Map<string, HeatmapSlot>();
    for (const s of heatmapSlots) {
      map.set(`${s.dayOfWeek}-${s.startHour}`, s);
    }
    return map;
  }, [heatmapSlots]);

  const visibleStartHours = useMemo(() => {
    const candidateHours = getVisibleScheduleHours();
    return candidateHours.filter((h) => h + Math.ceil(durationHours) <= 24 && h + durationHours <= 24);
  }, [durationHours]);

  const submissionPercent = Math.round(submissionSummary.submissionRatio * 100);

  return (
    <div className="space-y-4">
      {/* 1. Tiến độ nộp lịch & Bộ chọn thời lượng */}
      <div className="ui-card p-4 md:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className="text-[15px] font-bold tabular-nums"
                style={{ color: 'var(--text-primary)' }}
              >
                Đã nộp lịch: {submissionSummary.submittedCount}/{submissionSummary.totalActiveCount} thành viên
              </span>
              <StatusPill tone={submissionSummary.submittedCount > 0 ? 'accent' : 'neutral'}>
                <span className="tabular-nums">{submissionPercent}%</span>
              </StatusPill>
            </div>
            <div
              className="w-full h-2 rounded-full overflow-hidden"
              style={{ backgroundColor: 'var(--bg-surface-secondary)' }}
            >
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${submissionPercent}%`,
                  backgroundColor: 'var(--color-accent)',
                }}
              />
            </div>
          </div>

          {submissionSummary.unsubmittedMembers.length > 0 && (
            <button
              type="button"
              onClick={() => setShowUnsubmittedList((v) => !v)}
              className="ui-btn ui-btn-secondary px-3.5 shrink-0 self-start sm:self-auto"
            >
              <Users className="w-4 h-4 shrink-0" />
              <span>Chưa nộp ({submissionSummary.unsubmittedMembers.length})</span>
              {showUnsubmittedList ? (
                <ChevronUp className="w-4 h-4 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 shrink-0" />
              )}
            </button>
          )}
        </div>

        {showUnsubmittedList && submissionSummary.unsubmittedMembers.length > 0 && (
          <div className="ui-tile p-3 flex flex-wrap gap-1.5">
            {submissionSummary.unsubmittedMembers.map((m) => (
              <span
                key={m.id}
                className="ui-pill ui-pill-neutral text-[12px]"
                style={{ backgroundColor: 'var(--bg-surface)' }}
              >
                {m.name}
              </span>
            ))}
          </div>
        )}

        {/* Bộ chọn thời lượng (1h / 1.5h / 2h / 3h) */}
        <div className="pt-2 border-t ui-divider flex items-center gap-2 flex-wrap">
          <span
            className="inline-flex items-center gap-1.5 text-[14px] font-semibold mr-1"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Clock className="w-4 h-4 shrink-0" />
            <span>Thời lượng ca:</span>
          </span>
          <div
            role="radiogroup"
            aria-label="Chọn thời lượng buổi đánh"
            className="ui-segmented-track inline-flex items-center gap-1"
          >
            {SESSION_DURATION_OPTIONS.map((opt) => {
              const active = durationHours === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setDurationHours(opt)}
                  className="min-h-[44px] min-w-[56px] px-3 rounded-xl text-[14px] font-bold tabular-nums transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--color-accent)' : 'transparent',
                    color: active ? 'var(--text-on-accent)' : 'var(--text-secondary)',
                  }}
                >
                  {opt}h
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 2. Khối gọn duy nhất: Gợi ý xếp buổi (2 buổi | 3 buổi — bấm chọn mới hiện) */}
      <div className="ui-card p-4 md:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <CalendarCheck2
              className="w-5 h-5 shrink-0"
              style={{ color: 'var(--color-accent)' }}
            />
            <h3
              className="text-[16px] font-bold truncate"
              style={{ color: 'var(--text-primary)' }}
            >
              Gợi ý xếp buổi
            </h3>
          </div>

          <div
            role="group"
            aria-label="Chọn số buổi gợi ý trong tuần"
            className="ui-segmented-track grid grid-cols-2 sm:inline-flex items-center gap-1 shrink-0"
          >
            {([2, 3] as const).map((count) => {
              const active = selectedSessionCount === count;
              return (
                <button
                  key={count}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setSelectedSessionCount((prev) => (prev === count ? null : count))
                  }
                  className="min-h-[44px] px-4 rounded-xl text-[14px] font-bold tabular-nums transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--color-accent)' : 'transparent',
                    color: active ? 'var(--text-on-accent)' : 'var(--text-secondary)',
                  }}
                >
                  {count} buổi
                </button>
              );
            })}
          </div>
        </div>

        {sessionSuggestion && (
          <div className="pt-1 space-y-2">
            {sessionSuggestion.status === 'INSUFFICIENT_PLAYERS' ? (
              <div
                className="ui-tile px-3.5 py-3 text-[14px]"
                style={{ color: 'var(--text-secondary)' }}
              >
                Không đủ người xếp lịch (cần tối thiểu 4 người/buổi)
              </div>
            ) : (
              sessionSuggestion.sessions.map((slot, idx) => (
                <div
                  key={`${slot.dayOfWeek}-${slot.startHour}`}
                  className="ui-tile min-h-[52px] px-3.5 py-2 flex items-center justify-between gap-3"
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0 text-[14px]">
                    <span
                      className="font-bold tabular-nums"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {formatWindowLabel(slot.dayOfWeek, slot.startHour, slot.endHour)}
                    </span>
                    <span aria-hidden="true" style={{ color: 'var(--text-muted)' }}>
                      ·
                    </span>
                    <span
                      className="font-semibold tabular-nums"
                      style={{ color: 'var(--color-accent)' }}
                    >
                      {slot.freeCount}/{slot.submittedCount} người
                    </span>
                  </div>

                  {canFinalize && (
                    <button
                      type="button"
                      onClick={() =>
                        onSelectHeatmapSlot(
                          slot,
                          slot.fullFreeMemberIds,
                          `Buổi ${idx + 1}`
                        )
                      }
                      aria-label={`Đưa vào buổi: ${formatWindowLabel(
                        slot.dayOfWeek,
                        slot.startHour,
                        slot.endHour
                      )}`}
                      className="ui-btn ui-btn-primary px-3.5 shrink-0 text-[14px]"
                    >
                      Đưa vào buổi
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* 3. Lưới Heatmap đơn sắc (--color-accent) */}
      <div className="ui-card p-4 md:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h3
              className="text-[16px] font-bold"
              style={{ color: 'var(--text-primary)' }}
            >
              Bản đồ người rảnh ({durationHours}h/ca)
            </h3>
            <p className="text-[14px]" style={{ color: 'var(--text-secondary)' }}>
              Chạm vào bất kỳ ô nào để xem danh sách rảnh / vào muộn / về sớm và chốt kèo
            </p>
          </div>

          {/* Chú giải 5 bậc opacity đơn sắc --color-accent */}
          <div className="flex items-center gap-1.5 text-[12px] shrink-0" style={{ color: 'var(--text-muted)' }}>
            <span>Ít</span>
            <span className="w-4 h-4 rounded ui-heatmap-0 inline-block" aria-hidden="true" />
            <span className="w-4 h-4 rounded ui-heatmap-1 inline-block" aria-hidden="true" />
            <span className="w-4 h-4 rounded ui-heatmap-2 inline-block" aria-hidden="true" />
            <span className="w-4 h-4 rounded ui-heatmap-3 inline-block" aria-hidden="true" />
            <span className="w-4 h-4 rounded ui-heatmap-4 inline-block" aria-hidden="true" />
            <span>Đông</span>
          </div>
        </div>

        <div className="overflow-x-auto -mx-1 px-1">
          <table className="w-full min-w-[520px] border-separate border-spacing-1">
            <thead>
              <tr>
                <th
                  className="w-[82px] sticky left-0 z-10 text-left text-[14px] font-semibold px-2 py-1.5"
                  style={{
                    color: 'var(--text-secondary)',
                    backgroundColor: 'var(--bg-surface)',
                  }}
                >
                  Giờ vào
                </th>
                {SCHEDULE_DAYS.map((day: DayOfWeek) => (
                  <th key={day} className="text-center px-1 py-1">
                    <div className="text-[14px] font-bold" style={{ color: 'var(--text-primary)' }}>
                      {DAY_LABELS_VI[day]}
                    </div>
                    {weekDisplay.dayDateLabels[day] && (
                      <div
                        className="text-[12px] tabular-nums"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {weekDisplay.dayDateLabels[day]}
                      </div>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleStartHours.map((startHour: ScheduleHour) => {
                const endHour = startHour + durationHours;
                return (
                  <tr key={startHour}>
                    <td
                      className="sticky left-0 z-10 text-[14px] font-semibold tabular-nums px-2 py-1 whitespace-nowrap"
                      style={{
                        color: 'var(--text-secondary)',
                        backgroundColor: 'var(--bg-surface)',
                      }}
                    >
                      {formatHourPoint(startHour)}–{formatHourPoint(endHour)}
                    </td>
                    {SCHEDULE_DAYS.map((day: DayOfWeek) => {
                      const slot = slotMap.get(`${day}-${startHour}`);
                      if (!slot) {
                        return <td key={day} />;
                      }
                      const tier = getHeatmapIntensityTier(slot);
                      return (
                        <td key={day} className="p-0">
                          <button
                            type="button"
                            onClick={() => onSelectHeatmapSlot(slot)}
                            aria-label={`${formatWindowLabel(
                              day,
                              slot.startHour,
                              slot.endHour
                            )}: ${slot.freeCount}/${slot.submittedCount} rảnh trọn buổi`}
                            className={`w-full min-h-[46px] px-1.5 py-1 flex flex-col items-center justify-center ui-heatmap-cell ui-heatmap-${tier}`}
                          >
                            <span className="text-[14px] font-bold tabular-nums leading-tight">
                              {slot.freeCount}/{slot.submittedCount}
                            </span>
                            {slot.partialCount > 0 && (
                              <span className="text-[12px] tabular-nums leading-tight opacity-85">
                                +{slot.partialCount} kíp
                              </span>
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
