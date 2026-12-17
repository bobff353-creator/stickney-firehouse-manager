'use client';
import { useId, useRef, useState } from 'react';
import { typedExpiration, validDrugDate } from './inventory-drug-model';

const months = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const two = (value: number) => String(value).padStart(2, '0');

export function displayExpiration(value: string) {
  if (value === 'unknown') return 'Unable to verify';
  if (!validDrugDate(value)) return value;
  return value.slice(5, 7) + '/' + value.slice(8) + '/' + value.slice(0, 4);
}

export function ExpirationField({
  value,
  onChange,
  label,
  disabled,
  today,
}: {
  value: string;
  onChange: (date: string) => void;
  label: string;
  disabled: boolean;
  today: string;
}) {
  const calendarId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [calendar, setCalendar] = useState<number | null>(null);
  const unknown = value === 'unknown';
  const date = validDrugDate(value) ? value : today;
  const selectedMonth = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
  const monthIndex = calendar ?? selectedMonth;
  const year = Math.floor(monthIndex / 12),
    month = monthIndex % 12;
  const prefix = String(year).padStart(4, '0') + '-' + two(month + 1);
  const first = new Date(prefix + '-01T12:00:00Z');
  const last = new Date(first);
  last.setUTCMonth(month + 1, 0);
  const invalid = !!value && !unknown && !validDrugDate(value);
  const close = () => {
    setCalendar(null);
    trigger.current?.focus({ preventScroll: true });
  };
  const showError = invalid && value.length >= 8;
  return (
    <div className="drug-date">
      <div className="expiration-entry">
        <label>
          {label}
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder="MM/DD/YYYY"
            value={unknown ? '' : displayExpiration(value)}
            disabled={disabled || unknown}
            aria-invalid={showError}
            aria-describedby={showError ? calendarId + '-error' : undefined}
            onFocus={() => setCalendar(null)}
            onChange={(event) => onChange(typedExpiration(event.target.value))}
          />
        </label>
        <button
          ref={trigger}
          type="button"
          className="expiration-trigger"
          disabled={disabled || unknown}
          aria-label="Choose expiration date on calendar"
          title="Choose expiration date"
          aria-expanded={calendar !== null}
          aria-controls={calendar !== null ? calendarId : undefined}
          onClick={() => {
            setCalendar(calendar === null ? selectedMonth : null);
            if (calendar === null)
              requestAnimationFrame(() =>
                document.getElementById(calendarId)?.scrollIntoView({ block: 'center' }),
              );
          }}
        >
          <svg
            aria-hidden="true"
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <rect x="3" y="5" width="18" height="16" rx="2" />
            <path d="M7 3v4m10-4v4M3 10h18M8 15h2m4 0h2" />
          </svg>
        </button>
      </div>
      {showError && (
        <small id={calendarId + '-error'} role="alert">
          Enter a real date as MM/DD/YYYY or use the calendar.
        </small>
      )}
      {calendar !== null && !disabled && !unknown && (
        <div
          className="expiration-calendar"
          role="group"
          id={calendarId}
          aria-label="Expiration calendar"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              close();
            }
          }}
        >
          <div className="expiration-nav">
            <button
              type="button"
              aria-label="Previous month"
              disabled={monthIndex <= 12}
              onClick={() => setCalendar(monthIndex - 1)}
            >
              ‹
            </button>
            <select
              aria-label="Month"
              value={month}
              onChange={(event) => setCalendar(year * 12 + Number(event.target.value))}
            >
              {months.map((name, i) => (
                <option key={name} value={i}>
                  {name.slice(0, 3)}
                </option>
              ))}
            </select>
            <select
              aria-label="Year"
              value={year}
              onChange={(event) => setCalendar(Number(event.target.value) * 12 + month)}
            >
              {Array.from({ length: 41 }, (_, i) => Number(today.slice(0, 4)) - 10 + i)
                .concat(year)
                .filter((n, i, all) => all.indexOf(n) === i)
                .sort((a, b) => a - b)
                .map((n) => (
                  <option key={n}>{n}</option>
                ))}
            </select>
            <button
              type="button"
              aria-label="Next month"
              disabled={monthIndex >= 119999}
              onClick={() => setCalendar(monthIndex + 1)}
            >
              ›
            </button>
          </div>
          <div className="expiration-days">
            {'SMTWTFS'.split('').map((day, i) => (
              <span aria-hidden="true" key={i}>
                {day}
              </span>
            ))}
            {Array.from({ length: last.getUTCDate() }, (_, i) => {
              const iso = prefix + '-' + two(i + 1);
              return (
                <button
                  type="button"
                  key={iso}
                  aria-pressed={value === iso}
                  aria-current={iso === today ? 'date' : undefined}
                  style={i === 0 ? { gridColumnStart: first.getUTCDay() + 1 } : undefined}
                  aria-label={months[month] + ' ' + (i + 1) + ', ' + year}
                  onClick={() => {
                    onChange(iso);
                    close();
                  }}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
          <button type="button" onClick={close}>
            Close calendar
          </button>
        </div>
      )}
      <label className="drug-unknown">
        <input
          type="checkbox"
          checked={unknown}
          disabled={disabled}
          onChange={(event) => {
            setCalendar(null);
            onChange(event.target.checked ? 'unknown' : '');
          }}
        />
        Unable to verify expiration
      </label>
    </div>
  );
}
