import type { NextFunction, Request, Response } from "express";

/**
 * What every answer carries, errors included, unless a handler sets its own.
 *
 * Almost every answer holds someone's data or a link that opens it, so none
 * may be kept: without a rule iOS writes them to a cache on disk that signing
 * out does not empty. The others stop a browser from guessing a content type,
 * from showing an answer inside another page, and from ever using plain HTTP.
 */
const ANSWER_HEADERS = new Map([
  ["Cache-Control", "no-store"],
  ["X-Content-Type-Options", "nosniff"],
  ["Content-Security-Policy", "frame-ancestors 'none'"],
  ["Strict-Transport-Security", "max-age=31536000"],
]);

export const answerHeaders = (_req: Request, res: Response, next: NextFunction): void => {
  res.setHeaders(ANSWER_HEADERS);
  next();
};
