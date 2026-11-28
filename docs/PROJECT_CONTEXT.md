# Ngữ Cảnh Tổng Hợp Dự Án — Xếp Sân Cầu Lông (Badminton Pegboard)

> **Nguồn sự thật duy nhất (Single Source of Truth).**  
> Quy chuẩn kỹ thuật bất biến xem tại [CLAUDE.md](../CLAUDE.md). Hệ thiết kế & CSS tokens xem tại [docs/ui/DESIGN.md](ui/DESIGN.md).

---

## 1. Tổng Quan & Triết Lý Sản Phẩm
- **Bài toán:** Hỗ trợ Host điều phối nhóm đánh cầu lông phong trào (8–24+ người, tối đa 3 sân) công bằng, thao tác nhanh bằng 1 tay trên điện thoại, hỗ trợ offline (`localStorage`) và đồng bộ nhiều máy qua Supabase Realtime không cần đăng nhập tài khoản (phân quyền bằng mã phòng + PIN 4 số: `CO_HOST` vs `VIEWER`).
- **Host Authority:** Matchmaker chỉ gợi ý; vị trí xếp tay (`MANUAL`) luôn được tôn trọng, cảnh báo mềm thay vì chặn cứng vô lý, có `Undo`/`Redo` (tối đa 5 bước).
- **Tech Stack:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Vitest 5, Oxlint, `@supabase/supabase-js`, `qrcode`, triển khai trên Vercel.

---

## 2. Bản Đồ Mã Nguồn (`src/`)

| Nhóm | File chính | Vai trò |
| :--- | :--- | :--- |
| **Types** | `src/types/badminton.ts` | Toàn bộ kiểu domain (`Player`, `Court`, `NextUpDraft`, `PairRule`, `MatchHistory`, `SessionSettings`, `BadmintonSessionState`). |
| **State & Engine** | `src/engine/sessionReducer.ts`, `src/engine/useBadmintonSession.ts`, `src/engine/stateMigration.ts`, `src/engine/storage.ts` | Reducer thuần túy, hook quản lý session, migrate dữ liệu & lưu `localStorage`. |
| **Xếp sân & Luật** | `src/engine/matchmaker.ts`, `src/engine/nextUp.ts`, `src/engine/validateLineup.ts`, `src/engine/scoreValidation.ts` | Thuật toán gợi ý kèo Đôi/Đơn, giữ slot `MANUAL`, kiểm tra luật cặp/giao lưu, validate tỉ số cầu lông. |
| **Phân tích & Kèo** | `src/engine/skillAnalyzer.ts`, `src/engine/skillConfig.ts`, `src/engine/matchFeedbackStorage.ts`, `src/engine/betLedger.ts`, `src/engine/statsManager.ts`, `src/engine/clubRosterStorage.ts` | Theo dõi phong độ buổi đánh (`sessionFormOffset`), lưu feedback trận, sổ kèo độ, danh sách CLB. |
| **Tính tiền & VietQR** | `src/engine/settlement.ts`, `src/engine/vietqr.ts`, `src/hooks/useSettlementState.ts`, `src/utils/statementCsv.ts` | Công thức chia tiền sân/cầu/phụ phí/giảm người ít trận, sinh payload VietQR chuẩn EMVCo/NAPAS 247 + CRC-16, xuất CSV. |
| **Cloud Sync & AI** | `src/hooks/useCloudRoom.ts`, `src/services/supabaseSync.ts`, `src/services/geminiRankAdvisor.ts` | Đồng bộ Realtime 2 chiều (session + settlement), phòng online/PIN, lưu ảnh biên lai, gọi Gemini AI. |
| **Lịch tuần & CLB** | `src/types/schedule.ts`, `src/engine/scheduleEngine.ts`, `src/services/clubScheduleSync.ts`, `src/hooks/useClubSchedule.ts`, `src/components/schedule/ScheduleView.tsx`, `src/components/schedule/MyScheduleEditor.tsx`, `src/components/schedule/ScheduleHeatmap.tsx`, `src/components/schedule/FinalizeBookingSheet.tsx`, `src/components/schedule/ClubHostPanel.tsx`, `src/components/schedule/scheduleUiHelpers.ts`, `supabase/migrations/001_club_schedule_schema.sql`, `supabase/migrations/002_cleanup_and_delete_rpcs.sql` | Lưới lịch 18 kíp (`06:00–24:00`, 126 kíp/tuần, mặc định mở `Tuần sau`, dải quét drag-to-paint mobile riêng), bộ chọn thành viên Bottom Sheet chuẩn 1 tay, kế thừa ảo lịch `FIXED` sang tuần ISO (`Lưu lịch cứng` / `Về lịch cứng`), bảng `Lịch rảnh` đơn sắc `--color-accent` (`1h/1.5h/2h/3h`, ô rảnh một phần `+n`), Bottom Sheet chốt kèo 3 kịch bản (hiển thị khoảng giờ bận màu đỏ `Bận XX–YYh` cho nhóm `+n`, ưu tiên tái sử dụng phòng trống), bảng quản trị `CLUB_HOST`, giới hạn 3 phòng LIVE/CLB, xóa phòng/xóa CLB có xác thực PIN & dọn rác tự động (`cleanup_stale_records`). |
| **UI & Tiện ích** | `src/App.tsx`, `src/components/*`, `src/components/ui/Primitives.tsx`, `src/components/ui/SearchInput.tsx`, `src/styles/tokens.css`, `src/utils/searchText.ts`, `src/utils/imageCompress.ts` | Giao diện 5 tab đồng nhất cho cả Host & Viewer (`Lịch tuần`, `Sân`, `Hàng chờ` [gồm sub-tab `Danh sách chờ \| Luật cặp`], `Lịch sử`, `Tính tiền`), tìm kiếm tiếng Việt không dấu toàn ứng dụng, Header mobile gọn kèm nút đổi nhanh Sáng/Tối (`Sun/Moon`), banner phòng LIVE, modal VietQR thống nhất, nén ảnh biên lai. |

---

## 3. Các Quyết Định Nghiệp Vụ Đang Áp Dụng

1. **Xếp sân & Hàng chờ:**
   - **3 sân độc lập:** Gợi ý / Cân kèo / Đảo cặp / Xóa trắng ở Sân X không làm nhảy `nextUp` của sân khác.
   - **Giữ nguyên `MANUAL`:** Bấm *Gợi ý lại* luôn giữ các slot đã khóa tay, chỉ xoay các slot tự động.
   - **Ca 0 người chờ ở nhiều sân chung (`SHARED_POOL`):** Để trống `nextUp` khi vừa vào trận (chờ sân xong để trộn người, hoặc Host bấm gợi ý tay).
   - **Tách sân & Giao lưu:** Hỗ trợ chọn nhiều người để chuyển sân hàng loạt; trong `SlotSheet` có nút gạt *Giao lưu (hiện sân khác)* khi bật chế độ `Tách sân`.
   - **Tinh gọn Tab `Sân`, Header mobile & đồng bộ `Hàng chờ`–`CLB` (Stage D+, E, F):**
     - **Tìm kiếm & Header mobile:** Hỗ trợ tìm kiếm tiếng Việt không dấu (`normalizeSearchText` + `<SearchInput>`) ở Hàng chờ, Sổ CLB, Lịch sử, Tính tiền và Lịch tuần; gộp nút thanh toán VietQR thống nhất trên `SettlementTab`; Header mobile (`< 640px`) hiển thị gọn pill mã phòng, nút đổi giao diện Sáng/Tối (`Sun/Moon`), Cài đặt và Hoàn tác có điều kiện mà không đè tên app trên màn hình `360px–390px` (nút *Chuyển sang chế độ Xem* đặt trong `CloudRoomModal`).
     - **Tab `Sân` gọn trên mobile (Stage F):** Loại bỏ các câu hướng dẫn thừa, thu gọn khối trạng thái phía trên nút *Bắt đầu trận* khi sân trống đã xếp đủ `4/4` (hoặc `2/2` đơn) để không đẩy khu *Sắp vào sân* xuống sâu trên điện thoại, bảo toàn 100% thao tác xếp sân và Rule 2.
     - **Tab `Hàng chờ` & khóa đồng bộ `CLB` (Stage F):** Thống nhất bộ đếm `X đang chờ` (khớp 1–1 với badge `waitingCount` trên `BottomNav`) kèm `Y trên sân` (không lặp tổng 3 nơi); đặt `Điểm danh CLB` + `Thêm khách` trên 1 hàng ngang và đưa `Chọn nhiều` ngang hàng tiêu đề `Sẵn sàng`. Khi đang kết nối CLB (`clubCode != null`), chỉ `CLUB_HOST` được lưu thành viên mới vào Sổ CLB hoặc đồng bộ trình độ sang `club_members` trên Supabase (bao gồm cả nút `±` lẫn modal chọn nhanh 12 bậc trình); với khách vãng lai/người chơi lẻ hoặc khi không phải `CLUB_HOST`, thay đổi trình độ chỉ giữ trong phạm vi phòng đánh hiện tại để tránh lệch pha local–Cloud.
2. **Chốt trận & Tỉ số (`PostMatchModal.tsx`, `scoreValidation.ts`):**
   - Nút `×` chỉ đóng popup và **giữ nguyên trận đang đánh** trên sân; chỉ kết thúc trận khi bấm *Bỏ qua* hoặc *Lưu kết quả*.
   - Validate tỉ số: số nguyên không âm (`>= 0`), không cho hòa, dưới 30 điểm phải thắng cách biệt `>= 2` điểm, từ 30 điểm trở lên chấp nhận thắng cách biệt `>= 1` điểm (không khóa trần 30 để hỗ trợ kèo chạm/kéo dài).
3. **Tính tiền & VietQR (`SettlementTab.tsx`, `PaymentQrModal.tsx`):**
   - **Trần tiền bù giảm giá +30%:** Khóa mức bù tối đa `+30%` so với mức chia gốc cho mỗi người đánh đủ trận; nếu hụt thì co nhẹ mức giảm của nhóm đánh ít (ẩn ghi chú `+30%` rườm rà trên UI).
   - **Chế độ Theo giờ:** Tự nhân với số sân đang hoạt động; input số xử lý sạch số `0` đầu (không dính `0300000`).
   - **VietQR & Biên lai:** Tạo QR cục bộ bằng `qrcode` + Canvas (không phụ thuộc ảnh external CORS để tải về máy ổn định), nội dung chuyển khoản chuẩn `TEN IN HOA + noi dung`. Ảnh biên lai nén tự động và có fallback lưu Data URL inline nếu Supabase Storage thiếu bucket.
4. **Phân quyền thống nhất (`RoomRole × ClubRole`), Lịch tuần 18 kíp (`06:00–24:00`) & Định tuyến `?club=`:**
   - **BottomNav 5 tab cố định:** Cả Host (`OFFLINE` / `CO_HOST`) và `VIEWER` đều hiển thị đủ **5 tab** (`Lịch tuần`, `Sân`, `Hàng chờ`, `Lịch sử`, `Tính tiền`). Sub-tab `Luật cặp` nằm bên trong `Hàng chờ` và ẩn hoàn toàn với `VIEWER` của phòng đánh (giữ nguyên badge đỏ `conflictCount` trên `Hàng chờ` cho Host).
   - **Permission Matrix hợp nhất (`resolveUiPermissions`):** Tách bạch rạch ròi vai trò phòng đánh (`OFFLINE` / `CO_HOST` / `VIEWER`) với vai trò CLB (`GUEST` / `CLUB_MEMBER` / `CLUB_HOST`). Người đang ở chế độ `VIEWER` của phòng đánh vẫn có đầy đủ quyền `CLUB_MEMBER` trong tab `Lịch tuần` (xem lịch, tự thêm tên khi `allowSelfRegister = true`, báo lịch cá nhân, đặt PIN 4 số riêng). Chỉ `CLUB_HOST` được sửa trình độ, ẩn/xóa thành viên, reset PIN hộ, khóa/mở sổ tuần, chốt kèo vào Hàng chờ và ghim phòng LIVE.
   - **Kiến trúc Supabase, Bảo mật PIN & Dọn rác chống spam (`001` & `002`):** Dữ liệu CLB lưu trên `public.clubs`, `public.club_members` (có `auth_user_id` nullable & cột sinh `has_pin`), `public.member_schedules` (`unique (club_code, week_key, member_id)`). Bật RLS + column-level `GRANT SELECT` loại trừ tuyệt đối `host_pin_hash` / `pin_hash` (client bắt buộc query qua `*_PUBLIC_COLUMNS`, cấm `select('*')`); mọi thao tác ghi/xóa và băm/kiểm tra PIN bằng `extensions.crypt` (`pgcrypto`) thực thi qua các RPC `SECURITY DEFINER` (`SET search_path = public, extensions`). Migration `002_cleanup_and_delete_rpcs.sql` bổ sung `delete_club_with_pin`, `delete_room_with_pin` (chấp nhận Room PIN hoặc PIN Host CLB cha), giới hạn tối đa **3 phòng LIVE / CLB** (`MAX_ACTIVE_ROOMS_REACHED`), và `cleanup_stale_records()` tự xóa phòng trống `0 người` quá 24h hoặc phòng cũ quá 14 ngày kèm dọn `clubs.active_rooms`. Ghi chú/nhãn kín (`notes`, `tags`) của Host chỉ lưu ở `localStorage` ánh xạ theo `member.id` (UUID).
   - **Lưới 18 kíp, Mặc định `Tuần sau`, Kế thừa ảo `FIXED` & Bảng `Lịch rảnh` tối giản:** Mặc định khởi tạo vào **`Tuần sau`** (`getDefaultNextIsoWeekKey`) với nhãn thân thiện `Tuần sau` / `Tuần này` (các tuần khác hiện `Wxx` kèm khoảng ngày `dd/mm - dd/mm`) và banner khóa sổ rút gọn thành `Đã khóa lịch`. Hiển thị trọn vẹn **18 kíp/ngày (`06:00 – 24:00`, giờ `6..23`, 126 kíp/tuần)** cho cả Lịch cá nhân (7 nút thứ gọn 2 dòng `Thứ` + `Ngày`, nhãn nút rút gọn `Thêm thành viên` / `Cập nhật` / `Hoàn tác`) và bảng **`Lịch rảnh`** (`1h / 1.5h / 2h / 3h`, chỉ đếm thành viên active đã báo lịch vào mẫu số, đã loại bỏ hoàn toàn các khối gợi ý lịch để giữ bố cục tối giản). Trên từng ô `Lịch rảnh`, người rảnh một phần chỉ hiển thị gọn `+n`; khi bấm mở chi tiết khung giờ (`FinalizeBookingSheet`), các giờ bận liền kề của từng người nhóm `+n` được gộp chính xác (`mergeContiguousBusyHours` / `formatBusyWindowRanges`) và gắn badge đỏ `Bận XX–YYh` ngay cạnh tên. Thành viên active chưa có dòng lịch riêng trong tuần tự động **kế thừa ảo từ lịch `FIXED`** (`resolveEffectiveWeekEntries`) mà không tự ghi dòng rác xuống DB; thao tác lịch cứng gồm *Lưu lịch cứng* và *Về lịch cứng*. Luồng PIN cá nhân theo cơ chế **xem tự do, chạm sửa mới hỏi PIN**; `CLUB_HOST` sửa trực tiếp lịch của mọi thành viên không cần hỏi PIN cá nhân.
   - **Định tuyến, Tái sử dụng phòng trống & Cách ly vòng đời:** Truy cập mặc định mở tab `Sân`; chỉ tự mở `Lịch tuần` khi vào bằng `?club=CODE` (không kèm `?room=`) mà CLB chưa có sân LIVE; nếu CLB đang có sân LIVE thì giữ ở `Sân` và hiện banner 1 chạm vào phòng LIVE. Khi thiết bị đang ở sẵn phòng trực tuyến trống (`0 người`, `0 trận`, `isReusableEmptySession`), hệ thống ưu tiên tái sử dụng phòng hiện có thay vì sinh thêm mã phòng rác mới. Rời hoặc xóa phòng (`leaveRoom` / `deleteRoomWithPin`) chỉ dọn session, settlement & `localStorage` của phòng và xóa `?room=`/`?pin=`, **tuyệt đối không xóa** dữ liệu CLB; ngược lại xóa CLB (`deleteClubWithPin`) xác thực mã CLB + PIN Host và dọn sạch cache CLB + `?club=` trên URL. Ẩn tab Cấu hình Supabase khỏi `CloudRoomModal` khi app đã cấu hình qua `.env`.
5. **Phong độ buổi đánh (`skillAnalyzer.ts`, `matchmaker.ts`):**
   - Bảng thống kê phong độ buổi đánh luôn hiển thị ở tab AI; `sessionFormOffset` (biên `[-1.5, +1.5]`) tham gia vào hàm tính cân kèo khi xếp sân.

---

## 4. Điểm Đang Tạm Hoãn / Known Issues

> [!WARNING]
> **Gemini AI Rank Advisor (`src/services/geminiRankAdvisor.ts`) — TẠM HOÃN CHƯA SỬA**  
> Hiện đang gặp lỗi kết nối API Gemini (`HTTP 404` khi người dùng test thực tế). Theo chỉ đạo ở Đợt 5, tạm thời **chỉ ghi nhận, chưa sửa** cho tới khi người dùng yêu cầu và chốt phương án mới (dự kiến có thể cần `/grill-me` về logic AI điều chỉnh trình & xử lý API).

---

## 5. Lệnh Kiểm Tra Bắt Buộc
```bash
npm run check:harness   # tsc -b && vitest run && vite build (bắt buộc pass trước khi commit)
npm run lint            # oxlint
```
