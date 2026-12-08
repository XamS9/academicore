import type { NextFunction, Request, RequestHandler, Response } from "express";
import { z } from "zod";
import { ImportAttendanceDto, SaveSessionDto } from "./attendance.dto";
import { attendanceService } from "./attendance.service";

const param = (req: Request, name: string) =>
  z.object({ [name]: z.string().uuid() }).parse(req.params)[name];

function handle(status: number, action: (req: Request) => Promise<unknown>): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.status(status).json(await action(req));
    } catch (err) {
      next(err);
    }
  };
}

export class AttendanceController {
  getGroup = handle(200, (req) => attendanceService.getGroup(param(req, "groupId"), req.user!));
  saveSession = handle(200, (req) =>
    attendanceService.saveSession(param(req, "groupId"), SaveSessionDto.parse(req.body), req.user!),
  );
  deleteSession = handle(200, (req) => attendanceService.deleteSession(param(req, "id"), req.user!));
  importCsv = handle(200, (req) =>
    attendanceService.importCsv(param(req, "groupId"), ImportAttendanceDto.parse(req.body), req.user!),
  );
}

export const attendanceController = new AttendanceController();
