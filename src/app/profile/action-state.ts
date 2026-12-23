/** Result of a form Server Action, rendered next to the form. */
export interface ActionState {
  status: "idle" | "success" | "error";
  message: string;
}

export const IDLE: ActionState = { status: "idle", message: "" };
