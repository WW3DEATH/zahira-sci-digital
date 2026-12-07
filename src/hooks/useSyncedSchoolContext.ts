import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { isInBatch, useBatch } from '../context/BatchContext';
import {
  Assignment,
  LearningMaterial,
  ScheduledClass,
  SchoolEvent,
  Submission,
  TIMETABLE_DAYS,
  TimetableDay,
  TimetableEntry,
} from '../types';

export interface SyncedTimetablePeriod {
  periodLabel: string;
  time: string;
  startTime: string;
  endTime: string;
  subject: string;
  stream: string;
  teacher: string;
  room: string;
  notes?: string;
  batchName?: string;
  updatedAt?: string;
}

export interface SyncedTimetableDay {
  day: TimetableDay;
  periods: SyncedTimetablePeriod[];
}

export interface SyncedAssignmentItem {
  id: string;
  title: string;
  subject: string;
  dueDate: string;
  maxMarks: number;
  description: string;
  instructions: string;
  rubric?: string;
  fileName?: string;
  fileUrl?: string;
  batchName?: string;
  isSubmitted: boolean;
  status: string;
  marksObtained?: number;
  feedback?: string;
}

export interface SyncedScheduledClassItem {
  id: string;
  date: string;
  timeSlot: string;
  periodName?: string;
  subject: string;
  topic?: string;
  teacherName: string;
  room: string;
  notes?: string;
  batchName?: string;
}

export interface SyncedTimetableMaterialItem {
  title: string;
  subjectId: string;
  fileType: string;
  fileUrl?: string;
  description: string;
  teacherName?: string;
  createdAt: string;
}

export interface SyncedEventItem {
  title: string;
  date: string;
  endDate?: string;
  time?: string;
  type: string;
  location?: string;
  description?: string;
}

export interface SyncedSchoolContext {
  studentName: string;
  role: string;
  activeBatchId: string;
  activeBatchName: string;
  todayDay: TimetableDay;
  todayDate: string;
  weekRange: { start: string; end: string };
  timetable: SyncedTimetableDay[];
  weeklyScheduledClasses: SyncedScheduledClassItem[];
  uploadedTimetableMaterials: SyncedTimetableMaterialItem[];
  assignments: SyncedAssignmentItem[];
  events: SyncedEventItem[];
}

function toLocalYMD(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getCurrentWeekdayName(): TimetableDay {
  const map: TimetableDay[] = [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
  ];
  return map[new Date().getDay()] || 'Monday';
}

function getCurrentWeekRange(): { start: string; end: string } {
  const now = new Date();
  const dayIdx = now.getDay();
  const diffToMonday = dayIdx === 0 ? -6 : 1 - dayIdx;
  const monday = new Date(now);
  monday.setDate(now.getDate() + diffToMonday);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return {
    start: toLocalYMD(monday),
    end: toLocalYMD(sunday),
  };
}

function formatStream(stream?: string): string {
  if (stream === 'bio') return 'Biological Science';
  if (stream === 'physical') return 'Physical Science';
  return 'All Streams';
}

export function useSyncedSchoolContext(): SyncedSchoolContext {
  const { userProfile, activeRole } = useAuth();
  const { activeBatchId, activeBatch, getBatchName } = useBatch();
  const activeBatchName = activeBatch?.name || getBatchName(activeBatchId);

  const [timetableEntries, setTimetableEntries] = useState<TimetableEntry[]>([]);
  const [scheduledClasses, setScheduledClasses] = useState<ScheduledClass[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [events, setEvents] = useState<SchoolEvent[]>([]);
  const [materials, setMaterials] = useState<LearningMaterial[]>([]);

  useEffect(() => {
    const unsubTimetable = onSnapshot(
      collection(db, 'timetableEntries'),
      (snap) => {
        const list: TimetableEntry[] = [];
        snap.forEach((d) => list.push({ ...(d.data() as TimetableEntry), id: d.id }));
        setTimetableEntries(list);
      },
      () => {}
    );

    const unsubScheduled = onSnapshot(
      collection(db, 'scheduledClasses'),
      (snap) => {
        const list: ScheduledClass[] = [];
        snap.forEach((d) => list.push({ ...(d.data() as ScheduledClass), id: d.id }));
        setScheduledClasses(list);
      },
      () => {}
    );

    const unsubAssignments = onSnapshot(
      collection(db, 'assignments'),
      (snap) => {
        const list: Assignment[] = [];
        snap.forEach((d) => list.push({ ...(d.data() as Assignment), id: d.id }));
        setAssignments(list);
      },
      () => {}
    );

    const unsubSubmissions = onSnapshot(
      collection(db, 'submissions'),
      (snap) => {
        const list: Submission[] = [];
        snap.forEach((d) => list.push({ ...(d.data() as Submission), id: d.id }));
        setSubmissions(list);
      },
      () => {}
    );

    const unsubEvents = onSnapshot(
      collection(db, 'schoolEvents'),
      (snap) => {
        const list: SchoolEvent[] = [];
        snap.forEach((d) => list.push({ ...(d.data() as SchoolEvent), id: d.id }));
        setEvents(list);
      },
      () => {}
    );

    const unsubMaterials = onSnapshot(
      collection(db, 'materials'),
      (snap) => {
        const list: LearningMaterial[] = [];
        snap.forEach((d) => list.push({ ...(d.data() as LearningMaterial), id: d.id }));
        setMaterials(list);
      },
      () => {}
    );

    return () => {
      unsubTimetable();
      unsubScheduled();
      unsubAssignments();
      unsubSubmissions();
      unsubEvents();
      unsubMaterials();
    };
  }, []);

  return useMemo(() => {
    const todayDate = toLocalYMD(new Date());
    const todayDay = getCurrentWeekdayName();
    const weekRange = getCurrentWeekRange();

    const batchTimetable = timetableEntries
      .filter((entry) => isInBatch(entry.batchId, activeBatchId))
      .sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));

    const timetable: SyncedTimetableDay[] = TIMETABLE_DAYS.map((day) => {
      const daySlots = batchTimetable
        .filter((entry) => entry.dayOfWeek === day)
        .map((entry) => ({
          periodLabel: entry.periodLabel || 'Class',
          time: `${entry.startTime || ''}${entry.endTime ? ` - ${entry.endTime}` : ''}`.trim(),
          startTime: entry.startTime || '',
          endTime: entry.endTime || '',
          subject: entry.subject || 'Subject',
          stream: formatStream(entry.stream),
          teacher: entry.teacherName || 'Faculty',
          room: entry.room || 'TBA',
          notes: entry.notes,
          batchName: entry.batchName || getBatchName(entry.batchId),
          updatedAt: entry.updatedAt,
        }));
      return { day, periods: daySlots };
    }).filter((d) => d.periods.length > 0);

    const weeklyScheduledClasses: SyncedScheduledClassItem[] = scheduledClasses
      .filter((sc) => isInBatch(sc.batchId, activeBatchId))
      .filter((sc) => !sc.date || sc.date >= weekRange.start)
      .sort((a, b) => {
        const dateCmp = (a.date || '').localeCompare(b.date || '');
        if (dateCmp !== 0) return dateCmp;
        return (a.timeSlot || '').localeCompare(b.timeSlot || '');
      })
      .slice(0, 35)
      .map((sc) => ({
        id: sc.id,
        date: sc.date,
        timeSlot: sc.timeSlot,
        periodName: sc.periodName,
        subject: sc.subject,
        topic: sc.topic,
        teacherName: sc.teacherName,
        room: sc.room,
        notes: sc.notes,
        batchName: sc.batchName || getBatchName(sc.batchId),
      }));

    const uploadedTimetableMaterials: SyncedTimetableMaterialItem[] = materials
      .filter((m) => isInBatch(m.batchId, activeBatchId))
      .filter((m) => {
        const haystack = `${m.title || ''} ${m.description || ''} ${m.subjectId || ''}`;
        return /timetable|time\s*table|schedule|routine|bell/i.test(haystack);
      })
      .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
      .map((m) => ({
        title: m.title,
        subjectId: m.subjectId,
        fileType: m.fileType,
        fileUrl: m.fileUrl,
        description: m.description,
        teacherName: m.teacherName,
        createdAt: m.createdAt,
      }));

    const userSubs = submissions.filter(
      (s) => s.studentId === userProfile?.userId && isInBatch(s.batchId, activeBatchId)
    );

    const syncedAssignments: SyncedAssignmentItem[] = assignments
      .filter((a) => isInBatch(a.batchId, activeBatchId))
      .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''))
      .map((a) => {
        const sub = userSubs.find((s) => s.assignmentId === a.id);
        return {
          id: a.id,
          title: a.title,
          subject: a.subjectId || 'Coursework',
          dueDate: a.dueDate,
          maxMarks: a.maxMarks,
          description: a.description,
          instructions: a.instructions,
          rubric: a.rubric,
          fileName: a.fileName,
          fileUrl: a.fileUrl,
          batchName: a.batchName || getBatchName(a.batchId),
          isSubmitted: !!sub,
          status: sub ? sub.status : 'not_submitted',
          marksObtained: sub?.marksObtained,
          feedback: sub?.feedback,
        };
      });

    const syncedEvents: SyncedEventItem[] = events
      .filter((e) => isInBatch(e.batchId, activeBatchId))
      .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''))
      .map((e) => ({
        title: e.title,
        date: e.startDate,
        endDate: e.endDate,
        time: e.time,
        type: e.type,
        location: e.location,
        description: e.description,
      }));

    return {
      studentName: userProfile?.fullName || 'Scholar',
      role: activeRole,
      activeBatchId,
      activeBatchName,
      todayDay,
      todayDate,
      weekRange,
      timetable,
      weeklyScheduledClasses,
      uploadedTimetableMaterials,
      assignments: syncedAssignments,
      events: syncedEvents,
    };
  }, [
    timetableEntries,
    scheduledClasses,
    assignments,
    submissions,
    events,
    materials,
    activeBatchId,
    activeBatchName,
    getBatchName,
    userProfile?.fullName,
    userProfile?.userId,
    activeRole,
  ]);
}
