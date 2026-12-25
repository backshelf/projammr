/** Why the Lab cannot play a source; `reason` is written for the listener. */
export class LabUnavailable extends Error {
  constructor(
    readonly reason: string,
    readonly retryable = false
  ) {
    super(reason);
    this.name = "LabUnavailable";
  }
}
