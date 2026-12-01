import { describe, expect, it } from 'vitest';
import { parseCents, parseCsv, parseDate, parseDecimal3 } from './parse';

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, embedded newlines, CRLF and BOM', () => {
    const rows = parseCsv('﻿Name,Note\r\n"Acme, Inc.","He said ""hi""\nsecond line"\r\nBob,\r\n\r\n');
    expect(rows).toEqual([
      ['Name', 'Note'],
      ['Acme, Inc.', 'He said "hi"\nsecond line'],
      ['Bob', ''],
    ]);
  });
});

describe('parseCents', () => {
  it('parses exported money strings exactly', () => {
    expect(parseCents('1,234.50')).toBe(123450);
    expect(parseCents('$0.1')).toBe(10);
    expect(parseCents('(12.00)')).toBe(-1200);
    expect(parseCents('USD 99')).toBe(9900);
    expect(parseCents('12.345')).toBe(1235);
    expect(parseCents('19.99')).toBe(1999);
    expect(parseCents('abc')).toBeNull();
    expect(parseCents('')).toBeNull();
  });
});

describe('parseDecimal3', () => {
  it('parses quantities and percents', () => {
    expect(parseDecimal3('1.5')).toBe(1.5);
    expect(parseDecimal3('8.875%')).toBe(8.875);
    expect(parseDecimal3('x')).toBeNull();
  });
});

describe('parseDate', () => {
  it('parses ISO, slash and month-name dates', () => {
    expect(parseDate('2024-03-05')).toBe('2024-03-05');
    expect(parseDate('03/05/2024')).toBe('2024-03-05');
    expect(parseDate('03/05/2024', 'DMY')).toBe('2024-05-03');
    expect(parseDate('Mar 5, 2024')).toBe('2024-03-05');
    expect(parseDate('5 March 2024')).toBe('2024-03-05');
    expect(parseDate('02/30/2024')).toBeNull();
    expect(parseDate('soon')).toBeNull();
  });
});
