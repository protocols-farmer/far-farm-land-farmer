"use client";

import * as React from "react";
import { format } from "date-fns";
import { Calendar as CalendarIcon, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const pad2 = (n: number) => String(n).padStart(2, "0");

const parseLocalDate = (ymd: string): Date | undefined => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!m) return undefined;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(year, month - 1, day);
  if (
    d.getFullYear() !== year ||
    d.getMonth() !== month - 1 ||
    d.getDate() !== day
  ) {
    return undefined;
  }
  return d;
};

const formatLocalDate = (d: Date): string =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

const parseLocalDateTime = (
  value: string,
): { date: Date; hour: string; minute: string } | undefined => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value.trim());
  if (!m) return undefined;
  const date = parseLocalDate(`${m[1]}-${m[2]}-${m[3]}`);
  if (!date) return undefined;
  return { date, hour: m[4], minute: m[5] };
};

const HOURS = Array.from({ length: 24 }, (_, i) => pad2(i));
const MINUTES = Array.from({ length: 60 }, (_, i) => pad2(i));

export interface DatePickerProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  minDate?: string;
  maxDate?: string;
  placeholder?: string;
  disabled?: boolean;
  clearable?: boolean;
  className?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
}

/**
 * Reusable shadcn Calendar date picker storing YYYY-MM-DD strings.
 */
export function DatePicker({
  id,
  value,
  onChange,
  minDate,
  maxDate,
  placeholder = "Pick a date",
  disabled = false,
  clearable = false,
  className,
  "aria-label": ariaLabel,
  "aria-invalid": ariaInvalid,
}: DatePickerProps) {
  const [open, setOpen] = React.useState(false);

  const selected = parseLocalDate(value);
  const min = minDate ? parseLocalDate(minDate) : undefined;
  const max = maxDate ? parseLocalDate(maxDate) : undefined;

  const isDisabledDay = (day: Date) => {
    if (min && day < min) return true;
    if (max && day > max) return true;
    return false;
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-invalid={ariaInvalid}
          className={cn(
            "w-full justify-start text-left font-normal",
            !selected && "text-muted-foreground",
            ariaInvalid && "border-destructive",
            className,
          )}
        >
          <CalendarIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="truncate">
            {selected ? format(selected, "PPP") : placeholder}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected ?? min ?? new Date()}
          disabled={isDisabledDay}
          onSelect={(day) => {
            if (!day) return;
            onChange(formatLocalDate(day));
            setOpen(false);
          }}
        />
        {clearable && selected && (
          <div className="flex justify-end border-t p-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
            >
              <X className="h-3.5 w-3.5" />
              Clear
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

export interface DateTimePickerProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  minDate?: string;
  maxDate?: string;
  defaultTime?: string;
  placeholder?: string;
  disabled?: boolean;
  clearable?: boolean;
  className?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
}

/**
 * Reusable shadcn Calendar + time picker storing local YYYY-MM-DDTHH:mm strings.
 */
export function DateTimePicker({
  id,
  value,
  onChange,
  minDate,
  maxDate,
  defaultTime = "12:00",
  placeholder = "Pick date and time",
  disabled = false,
  clearable = true,
  className,
  "aria-label": ariaLabel,
  "aria-invalid": ariaInvalid,
}: DateTimePickerProps) {
  const [open, setOpen] = React.useState(false);

  const parsed = parseLocalDateTime(value);
  const selectedDate = parsed?.date;
  const [defaultHour = "12", defaultMinute = "00"] = defaultTime.split(":");
  const hour = parsed?.hour ?? defaultHour;
  const minute = parsed?.minute ?? defaultMinute;

  const min = minDate ? parseLocalDate(minDate) : undefined;
  const max = maxDate ? parseLocalDate(maxDate) : undefined;

  const isDisabledDay = (day: Date) => {
    if (min && day < min) return true;
    if (max && day > max) return true;
    return false;
  };

  const commit = (date: Date, nextHour: string, nextMinute: string) => {
    onChange(`${formatLocalDate(date)}T${nextHour}:${nextMinute}`);
  };

  const handleDaySelect = (day: Date | undefined) => {
    if (!day) return;
    commit(day, hour, minute);
  };

  const handleHourChange = (nextHour: string) => {
    const baseDate = selectedDate ?? min ?? new Date();
    commit(baseDate, nextHour, minute);
  };

  const handleMinuteChange = (nextMinute: string) => {
    const baseDate = selectedDate ?? min ?? new Date();
    commit(baseDate, hour, nextMinute);
  };

  const displayValue = selectedDate
    ? `${format(selectedDate, "PPP")} at ${hour}:${minute}`
    : placeholder;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-invalid={ariaInvalid}
          className={cn(
            "w-full justify-start text-left font-normal",
            !selectedDate && "text-muted-foreground",
            ariaInvalid && "border-destructive",
            className,
          )}
        >
          <CalendarIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{displayValue}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={selectedDate}
          defaultMonth={selectedDate ?? min ?? new Date()}
          disabled={isDisabledDay}
          onSelect={handleDaySelect}
        />
        <div className="flex items-center justify-between gap-2 border-t px-3 py-2.5">
          <span className="text-xs font-medium text-muted-foreground">Time</span>
          <div className="flex items-center gap-1.5">
            <Select value={hour} onValueChange={handleHourChange}>
              <SelectTrigger aria-label="Hour" className="h-8 w-[68px] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-56">
                {HOURS.map((h) => (
                  <SelectItem key={h} value={h} className="text-xs">
                    {h}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-xs text-muted-foreground">:</span>
            <Select value={minute} onValueChange={handleMinuteChange}>
              <SelectTrigger aria-label="Minute" className="h-8 w-[68px] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-56">
                {MINUTES.map((m) => (
                  <SelectItem key={m} value={m} className="text-xs">
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 border-t px-3 py-2">
          {clearable && selectedDate ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
            >
              <X className="h-3.5 w-3.5" />
              Clear
            </Button>
          ) : (
            <span />
          )}
          <Button type="button" size="sm" onClick={() => setOpen(false)}>
            Done
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
