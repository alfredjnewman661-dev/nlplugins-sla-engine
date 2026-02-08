import { getDb } from '../models/database';
import { 
  addMinutes, 
  isWeekend, 
  getDay, 
  setHours, 
  setMinutes, 
  isBefore, 
  isAfter,
  startOfDay,
  addDays,
  format,
  parse
} from 'date-fns';
import { toZonedTime, fromZonedTime } from 'date-fns-tz';

export interface DaySchedule {
  start: string; // "09:00"
  end: string;   // "17:00"
}

export interface WeekSchedule {
  0?: DaySchedule; // Sunday
  1?: DaySchedule; // Monday
  2?: DaySchedule;
  3?: DaySchedule;
  4?: DaySchedule;
  5?: DaySchedule;
  6?: DaySchedule; // Saturday
}

export interface BusinessHours {
  id: string;
  name: string;
  accountId: number;
  timezone: string;
  schedule: WeekSchedule;
  holidays: string[]; // ISO date strings
}

export async function getBusinessHours(id: string): Promise<BusinessHours | null> {
  const db = getDb();
  const row = await db('business_hours').where('id', id).first();
  
  if (!row) return null;
  
  return {
    id: row.id,
    name: row.name,
    accountId: row.account_id,
    timezone: row.timezone,
    schedule: JSON.parse(row.schedule || '{}'),
    holidays: JSON.parse(row.holidays || '[]')
  };
}

export async function getBusinessHoursForAccount(accountId: number): Promise<BusinessHours[]> {
  const db = getDb();
  const rows = await db('business_hours').where('account_id', accountId);
  
  return rows.map(row => ({
    id: row.id,
    name: row.name,
    accountId: row.account_id,
    timezone: row.timezone,
    schedule: JSON.parse(row.schedule || '{}'),
    holidays: JSON.parse(row.holidays || '[]')
  }));
}

/**
 * Calculate deadline considering business hours
 * Adds the specified minutes only during business hours
 */
export function calculateBusinessDeadline(
  startTime: Date,
  minutesToAdd: number,
  businessHours: BusinessHours
): Date {
  const { timezone, schedule, holidays } = businessHours;
  
  let currentTime = toZonedTime(startTime, timezone);
  let remainingMinutes = minutesToAdd;
  
  // Maximum iterations to prevent infinite loops
  const maxIterations = minutesToAdd + (365 * 24 * 60); // Max 1 year
  let iterations = 0;
  
  while (remainingMinutes > 0 && iterations < maxIterations) {
    iterations++;
    
    const dayOfWeek = getDay(currentTime) as keyof WeekSchedule;
    const daySchedule = schedule[dayOfWeek];
    const dateStr = format(currentTime, 'yyyy-MM-dd');
    
    // Check if it's a holiday
    if (holidays.includes(dateStr)) {
      currentTime = addDays(startOfDay(currentTime), 1);
      continue;
    }
    
    // Check if there's a schedule for this day
    if (!daySchedule) {
      currentTime = addDays(startOfDay(currentTime), 1);
      continue;
    }
    
    const [startHour, startMinute] = daySchedule.start.split(':').map(Number);
    const [endHour, endMinute] = daySchedule.end.split(':').map(Number);
    
    const businessStart = setMinutes(setHours(startOfDay(currentTime), startHour), startMinute);
    const businessEnd = setMinutes(setHours(startOfDay(currentTime), endHour), endMinute);
    
    // If current time is before business hours, move to start
    if (isBefore(currentTime, businessStart)) {
      currentTime = businessStart;
    }
    
    // If current time is after business hours, move to next day
    if (isAfter(currentTime, businessEnd) || currentTime >= businessEnd) {
      currentTime = addDays(startOfDay(currentTime), 1);
      continue;
    }
    
    // Calculate minutes until end of business hours
    const minutesUntilClose = Math.floor((businessEnd.getTime() - currentTime.getTime()) / 60000);
    
    if (remainingMinutes <= minutesUntilClose) {
      // We can fit all remaining minutes in today
      currentTime = addMinutes(currentTime, remainingMinutes);
      remainingMinutes = 0;
    } else {
      // Use up today's remaining hours and continue tomorrow
      remainingMinutes -= minutesUntilClose;
      currentTime = addDays(startOfDay(currentTime), 1);
    }
  }
  
  // Convert back to UTC
  return fromZonedTime(currentTime, timezone);
}

/**
 * Calculate elapsed business minutes between two times
 */
export function calculateBusinessMinutes(
  startTime: Date,
  endTime: Date,
  businessHours: BusinessHours
): number {
  const { timezone, schedule, holidays } = businessHours;
  
  let currentTime = toZonedTime(startTime, timezone);
  const targetTime = toZonedTime(endTime, timezone);
  let totalMinutes = 0;
  
  const maxIterations = 365 * 24 * 60;
  let iterations = 0;
  
  while (isBefore(currentTime, targetTime) && iterations < maxIterations) {
    iterations++;
    
    const dayOfWeek = getDay(currentTime) as keyof WeekSchedule;
    const daySchedule = schedule[dayOfWeek];
    const dateStr = format(currentTime, 'yyyy-MM-dd');
    
    if (holidays.includes(dateStr) || !daySchedule) {
      currentTime = addDays(startOfDay(currentTime), 1);
      continue;
    }
    
    const [startHour, startMinute] = daySchedule.start.split(':').map(Number);
    const [endHour, endMinute] = daySchedule.end.split(':').map(Number);
    
    const businessStart = setMinutes(setHours(startOfDay(currentTime), startHour), startMinute);
    const businessEnd = setMinutes(setHours(startOfDay(currentTime), endHour), endMinute);
    
    if (isBefore(currentTime, businessStart)) {
      currentTime = businessStart;
    }
    
    if (isAfter(currentTime, businessEnd)) {
      currentTime = addDays(startOfDay(currentTime), 1);
      continue;
    }
    
    const effectiveEnd = isBefore(targetTime, businessEnd) ? targetTime : businessEnd;
    
    if (isAfter(effectiveEnd, currentTime)) {
      totalMinutes += Math.floor((effectiveEnd.getTime() - currentTime.getTime()) / 60000);
    }
    
    currentTime = addDays(startOfDay(currentTime), 1);
  }
  
  return totalMinutes;
}

/**
 * Check if current time is within business hours
 */
export function isWithinBusinessHours(time: Date, businessHours: BusinessHours): boolean {
  const { timezone, schedule, holidays } = businessHours;
  
  const zonedTime = toZonedTime(time, timezone);
  const dayOfWeek = getDay(zonedTime) as keyof WeekSchedule;
  const daySchedule = schedule[dayOfWeek];
  const dateStr = format(zonedTime, 'yyyy-MM-dd');
  
  if (holidays.includes(dateStr) || !daySchedule) {
    return false;
  }
  
  const [startHour, startMinute] = daySchedule.start.split(':').map(Number);
  const [endHour, endMinute] = daySchedule.end.split(':').map(Number);
  
  const businessStart = setMinutes(setHours(startOfDay(zonedTime), startHour), startMinute);
  const businessEnd = setMinutes(setHours(startOfDay(zonedTime), endHour), endMinute);
  
  return !isBefore(zonedTime, businessStart) && isBefore(zonedTime, businessEnd);
}
