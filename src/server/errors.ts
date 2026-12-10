export class RetryableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RetryableError";
  }
}

export class FatalApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FatalApiError";
  }
}

export class NoImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoImageError";
  }
}
