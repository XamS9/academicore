import { api } from "./api";

export type AttendanceStatus = "PRESENT" | "ABSENT" | "LATE" | "EXCUSED";

export interface GroupAttendance {
  readOnly: boolean;
  period: { id: string; name: string; status: string };
  students: {
    id: string;
    studentCode: string;
    name: string;
    absences: number;
    absencePct: number | null;
    consecutiveAbsences: number;
    late: number;
    excused: number;
  }[];
  sessions: { id: string; sessionDate: string; records: { studentId: string; status: AttendanceStatus }[] }[];
}

const data = <T>(request: Promise<{ data: T }>) => request.then((r) => r.data);

export const attendanceService = {
  getGroup: (groupId: string) => data<GroupAttendance>(api.get(`/attendance/groups/${groupId}`)),
  saveSession: (groupId: string, sessionDate: string, records: { studentId: string; status: AttendanceStatus }[]) =>
    data<{ id: string; sessionDate: string; records: number }>(api.put(`/attendance/groups/${groupId}/sessions`, { sessionDate, records })),
  importCsv: (groupId: string, csv: string) =>
    data<{ sessions: number; records: number }>(api.post(`/attendance/groups/${groupId}/import`, { csv })),
  deleteSession: (id: string) => api.delete(`/attendance/sessions/${id}`),
};
