import { sendWaiting, type Gateway } from "./gateway.ts";

export async function runPaymentWorker(gateway: Gateway): Promise<{ sent: number; later: number; refused: number }> {
  return sendWaiting(gateway);
}
