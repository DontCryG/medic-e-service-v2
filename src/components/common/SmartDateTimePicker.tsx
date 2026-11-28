import { useState, useEffect } from 'react';
import SmartDatePicker from './SmartDatePicker';
import { Clock } from 'lucide-react';

interface SmartDateTimePickerProps {
  minDate?: Date;
  maxDate?: Date;
  placeholder?: string;
  value: Date | null;
  onChange: (date: Date | null) => void;
}

export default function SmartDateTimePicker({
  value,
  onChange,
  placeholder,
  minDate,
  maxDate,
}: SmartDateTimePickerProps) {
  const [timeStr, setTimeStr] = useState('');

  useEffect(() => {
    if (value) {
      const hh = value.getHours().toString().padStart(2, '0');
      const mm = value.getMinutes().toString().padStart(2, '0');
      setTimeStr(`${hh}:${mm}`);
    } else {
      setTimeStr('');
    }
  }, [value]);

  const handleDateChange = (date: Date | null) => {
    if (!date) {
      onChange(null);
      return;
    }
    const newDate = new Date(date);

    if (timeStr && timeStr.length === 5) {
      const [h, m] = timeStr.split(':');
      newDate.setHours(parseInt(h, 10), parseInt(m, 10), 0, 0);
    } else if (value) {
      newDate.setHours(value.getHours(), value.getMinutes(), 0, 0);
    } else {
      newDate.setHours(0, 0, 0, 0);
    }

    onChange(newDate);
  };

  const handleTimeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let val = e.target.value.replace(/[^0-9]/g, '');
    if (val.length > 4) val = val.slice(0, 4);

    let formatted = val;
    if (val.length >= 3) {
      formatted = `${val.slice(0, 2)}:${val.slice(2)}`;
    }

    setTimeStr(formatted);

    if (val.length === 4) {
      const h = parseInt(val.slice(0, 2), 10);
      const m = parseInt(val.slice(2), 10);

      if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
        const newDate = value ? new Date(value) : new Date();
        newDate.setHours(h, m, 0, 0);
        onChange(newDate);
      }
    }
  };

  const handleTimeBlur = () => {
    if (!timeStr) return;

    const val = timeStr.replace(':', '');
    if (val.length === 1 || val.length === 2) {
      const h = parseInt(val, 10);
      if (h >= 0 && h <= 23) {
        const finalTimeStr = `${h.toString().padStart(2, '0')}:00`;
        setTimeStr(finalTimeStr);

        const newDate = value ? new Date(value) : new Date();
        newDate.setHours(h, 0, 0, 0);
        onChange(newDate);
      } else {
        setTimeStr(
          value
            ? `${value.getHours().toString().padStart(2, '0')}:${value.getMinutes().toString().padStart(2, '0')}`
            : ''
        );
      }
    } else if (val.length === 3) {
      const h = parseInt(val.slice(0, 1), 10);
      const m = parseInt(val.slice(1), 10);
      if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
        const finalTimeStr = `0${h}:${m.toString().padStart(2, '0')}`;
        setTimeStr(finalTimeStr);

        const newDate = value ? new Date(value) : new Date();
        newDate.setHours(h, m, 0, 0);
        onChange(newDate);
      } else {
        setTimeStr(
          value
            ? `${value.getHours().toString().padStart(2, '0')}:${value.getMinutes().toString().padStart(2, '0')}`
            : ''
        );
      }
    } else if (val.length === 4) {
      const h = parseInt(val.slice(0, 2), 10);
      const m = parseInt(val.slice(2), 10);
      if (h > 23 || m > 59) {
        setTimeStr(
          value
            ? `${value.getHours().toString().padStart(2, '0')}:${value.getMinutes().toString().padStart(2, '0')}`
            : ''
        );
      }
    }
  };

  return (
    <div className="flex gap-2 w-full items-start">
      <div className="flex-1 min-w-[150px]">
        <SmartDatePicker
          selected={value}
          onChange={handleDateChange}
          minDate={minDate}
          maxDate={maxDate}
          placeholderText={placeholder || 'เลือกวันที่'}
        />
      </div>
      <div className="w-[100px] relative shrink-0">
        <Clock
          size={16}
          className="text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 z-[1] pointer-events-none"
        />
        <input
          type="text"
          aria-label="เวลา"
          value={timeStr}
          onChange={handleTimeChange}
          onBlur={handleTimeBlur}
          placeholder="เวลา"
          className="smart-datepicker-input !pl-9 !pr-2 text-center w-full tabular-nums"
        />
      </div>
    </div>
  );
}
