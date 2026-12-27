import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { DetailsPopup } from './DetailsPopup';
import { MenuSelect } from './MenuSelect';
import {
  calendarWindow,
  customWindow,
  inputDate,
  inputDateTime,
  isCalendarRange,
  rangeOptions,
  shiftCalendarWindow,
} from '../lib/ranges';
import type { CalendarRange, Range, TimeWindow } from '../lib/types';

type PickerRange = CalendarRange | 'custom';
interface Picker {
  kind: PickerRange;
  anchor: DOMRect;
}

export function RangeControl({
  range,
  period,
  onChange,
}: {
  range: Range;
  period: TimeWindow | null;
  onChange: (range: Range, period: TimeWindow | null) => void;
}) {
  const [picker, setPicker] = useState<Picker | null>(null);
  return (
    <div className="range-control">
      {period && isCalendarRange(range) && (
        <>
          <button
            className="icon-button period-nav"
            aria-label="Previous period"
            title="Previous period"
            onClick={() => onChange(range, shiftCalendarWindow(range, period, -1))}
          >
            <ChevronLeft size={13} />
          </button>
          <button
            className="icon-button period-nav"
            aria-label="Next period"
            title="Next period"
            disabled={period.end >= Date.now()}
            onClick={() => onChange(range, shiftCalendarWindow(range, period, 1))}
          >
            <ChevronRight size={13} />
          </button>
        </>
      )}
      {period && (
        <button
          className="icon-button period-nav"
          aria-label="Edit calendar interval"
          title={`${new Date(period.start).toLocaleString()} – ${new Date(period.end).toLocaleString()}`}
          onClick={(event) =>
            setPicker({
              kind: isCalendarRange(range) ? range : 'custom',
              anchor: event.currentTarget.getBoundingClientRect(),
            })
          }
        >
          <CalendarDays size={14} />
        </button>
      )}
      <MenuSelect
        className="time-range"
        label="Time range"
        value={range}
        options={rangeOptions.map((option) => ({ value: option.id, label: option.label }))}
        onChange={(value, anchor) => {
          const next = value as Range;
          if (isCalendarRange(next) || next === 'custom') setPicker({ kind: next, anchor });
          else onChange(next, null);
        }}
      />
      {picker && (
        <CalendarInterval
          key={picker.kind}
          kind={picker.kind}
          anchor={picker.anchor}
          initial={period}
          close={() => setPicker(null)}
          apply={(value) => {
            onChange(picker.kind, value);
            setPicker(null);
          }}
        />
      )}
    </div>
  );
}

function CalendarInterval({
  kind,
  anchor,
  initial,
  close,
  apply,
}: {
  kind: PickerRange;
  anchor: DOMRect;
  initial: TimeWindow | null;
  close: () => void;
  apply: (period: TimeWindow) => void;
}) {
  const now = Date.now();
  const initialDate = inputDate(initial?.start ?? now);
  const [date, setDate] = useState(initialDate);
  const [from, setFrom] = useState(inputDateTime(initial?.start ?? calendarWindow('calendarDay', initialDate).start));
  const [to, setTo] = useState(inputDateTime(initial?.end ?? now));
  const [active, setActive] = useState<'start' | 'end'>('start');
  const [month, setMonth] = useState(() => {
    const value = new Date(initial?.start ?? now);
    return +new Date(value.getFullYear(), value.getMonth(), 1);
  });
  const title =
    kind === 'custom' ? 'Custom interval' : kind === 'calendarDay' ? 'Day' : kind === 'calendarWeek' ? 'Week' : 'Month';
  let value: TimeWindow | null = null,
    error = '';
  try {
    value = kind === 'custom' ? customWindow(from, to) : calendarWindow(kind, date);
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }
  const first = new Date(month),
    today = calendarWindow('calendarDay', inputDate(now)).start;
  const days = Array.from(
    { length: 42 },
    (_, i) => new Date(first.getFullYear(), first.getMonth(), 1 - first.getDay() + i),
  );
  function pick(day: Date) {
    const input = inputDate(+day);
    if (kind === 'custom') {
      if (active === 'start') {
        setFrom(`${input}T${from.slice(11) || '00:00'}`);
        setActive('end');
      } else setTo(`${input}T${to.slice(11) || '23:59'}`);
    } else setDate(input);
  }
  function moveMonth(amount: number) {
    setMonth(+new Date(first.getFullYear(), first.getMonth() + amount, 1));
  }
  return (
    <DetailsPopup anchor={anchor} placement="bottom-end" className="calendar-popup" label={title} close={close}>
      <div className="calendar-heading">
        <button className="icon-button" aria-label="Previous month" onClick={() => moveMonth(-1)}>
          <ChevronLeft size={15} />
        </button>
        <strong>{first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</strong>
        <button
          className="icon-button"
          aria-label="Next month"
          disabled={month >= +new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1)}
          onClick={() => moveMonth(1)}
        >
          <ChevronRight size={15} />
        </button>
      </div>
      <div className="calendar-grid" role="grid" aria-label="Calendar">
        <div className="calendar-weekdays" role="row">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => (
            <span role="columnheader" key={day}>
              {day}
            </span>
          ))}
        </div>
        {Array.from({ length: 6 }, (_, week) => (
          <div className="calendar-week" role="row" key={week}>
            {days.slice(week * 7, week * 7 + 7).map((day) => {
              const stamp = +day,
                selected = value !== null && stamp <= value.end && stamp + 86_400_000 > value.start;
              return (
                <div role="gridcell" key={stamp}>
                  <button
                    type="button"
                    aria-label={`Choose ${day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`}
                    aria-pressed={selected}
                    disabled={stamp > today}
                    className={`${day.getMonth() !== first.getMonth() ? 'outside' : ''} ${stamp === today ? 'today' : ''} ${selected ? 'selected' : ''}`}
                    onClick={() => pick(day)}
                  >
                    {day.getDate()}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div className="calendar-fields">
        {kind === 'custom' ? (
          <>
            <label className={active === 'start' ? 'active' : ''}>
              From
              <input
                type="text"
                aria-label="Range start"
                placeholder="YYYY-MM-DDTHH:MM"
                pattern="\d{4}-\d{2}-\d{2}T\d{2}:\d{2}"
                spellCheck={false}
                autoComplete="off"
                value={from}
                onFocus={() => setActive('start')}
                onChange={(event) => setFrom(event.target.value)}
              />
            </label>
            <label className={active === 'end' ? 'active' : ''}>
              To
              <input
                type="text"
                aria-label="Range end"
                placeholder="YYYY-MM-DDTHH:MM"
                pattern="\d{4}-\d{2}-\d{2}T\d{2}:\d{2}"
                spellCheck={false}
                autoComplete="off"
                value={to}
                onFocus={() => setActive('end')}
                onChange={(event) => setTo(event.target.value)}
              />
            </label>
          </>
        ) : (
          <label>
            Date
            <input
              type="text"
              aria-label="Range date"
              placeholder="YYYY-MM-DD"
              pattern="\d{4}-\d{2}-\d{2}"
              spellCheck={false}
              autoComplete="off"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
        )}
        {kind === 'calendarWeek' && <p>Weeks run Monday through Sunday.</p>}
        <p>{error || 'Local time · available history only'}</p>
      </div>
      <footer className="calendar-actions">
        <button className="button" onClick={close}>
          Cancel
        </button>
        <button
          className="button primary"
          disabled={!value}
          onClick={() => {
            if (value) apply(value);
          }}
        >
          Apply
        </button>
      </footer>
    </DetailsPopup>
  );
}
