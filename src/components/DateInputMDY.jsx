import React, { useState, useEffect, useRef } from 'react';
import { Calendar } from 'lucide-react';

// value / onChange use YYYY-MM-DD (same as <input type="date">), but the user
// sees and types MM-DD-YYYY regardless of browser locale.
const isoToMDY = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? `${m[2]}-${m[3]}-${m[1]}` : '';
};

const mdyToIso = (mdy) => {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(mdy);
  if (!m) return '';
  const [, mm, dd, yyyy] = m;
  const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
  const valid = d.getFullYear() === Number(yyyy) && d.getMonth() === Number(mm) - 1 && d.getDate() === Number(dd);
  return valid ? `${yyyy}-${mm}-${dd}` : '';
};

export default function DateInputMDY({ value, onChange, required, className = '' }) {
  const [text, setText] = useState(isoToMDY(value));
  const pickerRef = useRef(null);

  // Keep the text in sync when the value changes from outside (picker, form reset)
  useEffect(() => {
    if (mdyToIso(text) !== value) setText(isoToMDY(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const handleType = (e) => {
    const digits = e.target.value.replace(/\D/g, '').slice(0, 8);
    let formatted = digits;
    if (digits.length > 4) formatted = `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
    else if (digits.length > 2) formatted = `${digits.slice(0, 2)}-${digits.slice(2)}`;
    setText(formatted);
    // Incomplete or impossible dates (e.g. 02-30-2026) clear the value so required-field checks catch them
    onChange(mdyToIso(formatted));
  };

  const openPicker = () => {
    const picker = pickerRef.current;
    if (!picker) return;
    if (typeof picker.showPicker === 'function') picker.showPicker();
    else picker.click();
  };

  const invalid = text.length === 10 && !mdyToIso(text);

  return (
    <div className="relative">
      <input
        type="text"
        inputMode="numeric"
        placeholder="MM-DD-YYYY"
        required={required}
        value={text}
        onChange={handleType}
        className={`${className} pr-11 ${invalid ? 'border-rose-400' : ''}`}
      />
      <button
        type="button"
        onClick={openPicker}
        className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-400 hover:text-emerald-600"
        title="Pick a date"
      >
        <Calendar className="w-4 h-4" />
      </button>
      {/* Native picker only supplies the calendar popup; it is never shown */}
      <input
        ref={pickerRef}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={value || ''}
        onChange={(e) => onChange(e.target.value)}
        className="absolute right-0 bottom-0 w-0 h-0 opacity-0 pointer-events-none"
      />
      {invalid && <p className="mt-1 text-[11px] text-rose-500">Invalid date, use MM-DD-YYYY</p>}
    </div>
  );
}
