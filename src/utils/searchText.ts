/**
 * Chuẩn hóa chuỗi tiếng Việt để tìm kiếm không dấu, không phân biệt hoa thường.
 * - Chuyển về chữ thường
 * - Tách dấu tổ hợp (NFD) và xóa toàn bộ dấu thanh
 * - Quy đổi đ / Đ -> d
 */
export function normalizeSearchText(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}
