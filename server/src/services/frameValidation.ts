import { z } from "zod";

export const inboundFrameSchema = z.object({
  caseId: z.string().min(1).max(80).optional(),
  usePlan: z.boolean().optional(),
  content: z.string().trim().min(1).max(12_000),
  sessionId: z.string().uuid().optional(),
  skillId: z.string().min(1),
  type: z.literal("start")
});

export type InboundFrame = z.infer<typeof inboundFrameSchema>;

export function parseInboundFrame(rawMessage: string): InboundFrame {
  if (Buffer.byteLength(rawMessage, "utf8") > 16_384) {
    throw new Error("Message exceeds the 16 KB limit");
  }

  return inboundFrameSchema.parse(JSON.parse(rawMessage));
}
