import { describe, expect, it } from 'vitest';
import { normalizeSearchText } from '../searchText';

describe('normalizeSearchText', () => {
  it('chuẩn hóa tiếng Việt có dấu và chữ đ/Đ về không dấu', () => {
    expect(normalizeSearchText('Hoàng Đạt')).toBe('hoang dat');
    expect(normalizeSearchText('Hoàng Đạt').includes(normalizeSearchText('dat'))).toBe(true);
    expect(normalizeSearchText('Tuấn Hùng')).toBe('tuan hung');
    expect(normalizeSearchText('Tuấn Hùng').includes(normalizeSearchText('hung'))).toBe(true);
    expect(normalizeSearchText('Đặng Thùy Trang')).toBe('dang thuy trang');
    expect(normalizeSearchText('ĐỖ MINH')).toBe('do minh');
  });

  it('giữ nguyên ký tự ASCII, số và chuỗi rỗng', () => {
    expect(normalizeSearchText('')).toBe('');
    expect(normalizeSearchText('TBY+ 123')).toBe('tby+ 123');
  });
});
