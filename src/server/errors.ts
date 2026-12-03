/**
 * Errors the API is happy to show to whoever caused them. Anything else that
 * gets thrown is logged and reported as a plain 500.
 */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: Record<string, string>;
  readonly extra?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    options: { fields?: Record<string, string>; extra?: Record<string, unknown> } = {},
  ) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.fields = options.fields;
    this.extra = options.extra;
  }
}

export const badRequest = (message: string, fields?: Record<string, string>) =>
  new AppError(400, "bad_request", message, { fields });

export const unauthorized = (message = "Sign in to continue.") => new AppError(401, "unauthorized", message);

export const forbidden = (message = "You don't have access to that.") => new AppError(403, "forbidden", message);

export const notFound = (message = "We couldn't find that.") => new AppError(404, "not_found", message);

export const conflict = (message: string, code = "conflict") => new AppError(409, code, message);

export const tooLarge = (message: string) => new AppError(413, "too_large", message);

export const tooMany = (message: string, retryAfterMs: number) =>
  new AppError(429, "too_many", message, { extra: { retryAfterMs } });
