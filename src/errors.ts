/** 退出/中断控制异常. */
export class CliExit extends Error {
  readonly code: number;

  constructor(code = 1, message = "") {
    super(message || `exit ${code}`);
    this.name = "CliExit";
    this.code = code;
  }
}
