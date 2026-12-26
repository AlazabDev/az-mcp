/** A failure whose message is safe to show to the dashboard or an AI client. */
export class AlazabError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'AlazabError';
  }
}
