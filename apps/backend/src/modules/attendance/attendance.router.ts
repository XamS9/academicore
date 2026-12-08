import { Router } from "express";
import { authenticate, authorize } from "../../middleware/auth.middleware";
import { attendanceController as c } from "./attendance.controller";

export const attendanceRouter = Router();

attendanceRouter.use(authenticate, authorize("TEACHER", "ADMIN"));
attendanceRouter.get("/groups/:groupId", c.getGroup);
attendanceRouter.put("/groups/:groupId/sessions", c.saveSession);
attendanceRouter.post("/groups/:groupId/import", c.importCsv);
attendanceRouter.delete("/sessions/:id", c.deleteSession);
