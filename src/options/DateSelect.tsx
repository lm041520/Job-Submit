import { ConfigProvider, DatePicker } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs, { type Dayjs } from 'dayjs';
import 'dayjs/locale/zh-cn';
import type React from 'react';

dayjs.locale('zh-cn');

type DatePrecision = 'month' | 'day';

interface DateSelectProps {
  value?: string;
  onChange: (value: string) => void;
  precision?: DatePrecision;
  /** 结束时间等场景允许「至今」/「随时」 */
  allowPresent?: boolean;
  presentLabel?: string;
  style?: React.CSSProperties;
  selectStyle?: React.CSSProperties;
  yearStart?: number;
  yearEnd?: number;
}

function parseStoredDate(value?: string): {
  year: string;
  month: string;
  day: string;
  present: boolean;
} {
  const raw = (value || '').trim();
  if (!raw) return { year: '', month: '', day: '', present: false };
  if (/至今|现在|随时|present|current|now/i.test(raw)) {
    return { year: '', month: '', day: '', present: true };
  }

  const match = raw.match(/(\d{4})\D+(\d{1,2})(?:\D+(\d{1,2}))?/);
  if (!match) return { year: '', month: '', day: '', present: false };

  return {
    year: match[1],
    month: String(Number(match[2])).padStart(2, '0'),
    day: match[3] ? String(Number(match[3])).padStart(2, '0') : '',
    present: false,
  };
}

function toDayjs(value: string | undefined, precision: DatePrecision): Dayjs | null {
  const parsed = parseStoredDate(value);
  if (parsed.present || !parsed.year || !parsed.month) return null;
  const day = precision === 'day' ? parsed.day || '01' : '01';
  const d = dayjs(`${parsed.year}-${parsed.month}-${day}`);
  return d.isValid() ? d : null;
}

/**
 * 个人信息日期：单个组合日期选择器（点一次选年月日），统一存 YYYY-MM-DD。
 * 网申填写时再按站点需要裁成年月或保留年月日。
 */
export function DateSelect({
  value,
  onChange,
  precision = 'day',
  allowPresent = false,
  presentLabel = '至今',
  style,
  selectStyle,
  yearStart = 1985,
  yearEnd = new Date().getFullYear() + 8,
}: DateSelectProps) {
  const parsed = parseStoredDate(value);
  const format = precision === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD';
  const pickerValue = toDayjs(value, precision);

  return (
    <ConfigProvider
      locale={zhCN}
      theme={{
        token: {
          colorPrimary: '#0f6b72',
          borderRadius: 10,
          controlHeight: 40,
          fontFamily: 'inherit',
        },
      }}
    >
      <div
        style={{
          display: 'flex',
          gap: '8px',
          alignItems: 'center',
          width: '100%',
          ...style,
        }}
      >
        {allowPresent && (
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              flex: 'none',
              fontSize: '13px',
              color: 'var(--color-muted)',
              whiteSpace: 'nowrap',
            }}
          >
            <input
              type="checkbox"
              checked={parsed.present}
              onChange={e => {
                if (e.target.checked) onChange(presentLabel);
                else onChange('');
              }}
            />
            {presentLabel}
          </label>
        )}

        <DatePicker
          value={parsed.present ? null : pickerValue}
          disabled={parsed.present}
          picker={precision === 'month' ? 'month' : 'date'}
          format={format}
          allowClear
          showNow={false}
          minDate={dayjs(`${yearStart}-01-01`)}
          maxDate={dayjs(`${yearEnd}-12-31`)}
          placeholder={precision === 'month' ? '选择年月' : '选择年月日'}
          onChange={d => {
            if (!d) {
              onChange('');
              return;
            }
            onChange(d.format(format));
          }}
          style={{ flex: 1, width: '100%', minWidth: 0, ...selectStyle }}
          getPopupContainer={(node: HTMLElement) => node.parentElement || document.body}
        />
      </div>
    </ConfigProvider>
  );
}
