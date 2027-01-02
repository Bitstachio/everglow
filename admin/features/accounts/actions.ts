"use server";

import { z } from "zod";
import type { Refusal } from "@/components/ui/confirm-dialog";
import { runChange } from "@/features/changes/run-change";
import * as deletion from "@/lib/api/account-deletion";
import * as picture from "@/lib/api/account-picture";
import * as api from "@/lib/api/suspensions";

const schema = z.object({ userId: z.uuid() });

export const suspendAccount = async (input: z.infer<typeof schema>): Promise<Refusal | null> =>
  runChange(schema, input, ({ userId }) => api.suspendAccount(userId));

const liftSchema = schema.extend({ suspendedAt: z.iso.datetime() });

export const liftSuspension = async (input: z.infer<typeof liftSchema>): Promise<Refusal | null> =>
  runChange(liftSchema, input, ({ userId, suspendedAt }) => api.liftSuspension(userId, suspendedAt));

const pictureSchema = schema.extend({ pictureVersion: z.string().min(1) });

export const removePicture = async (input: z.infer<typeof pictureSchema>): Promise<Refusal | null> =>
  runChange(pictureSchema, input, ({ userId, pictureVersion }) => picture.removePicture(userId, pictureVersion));

const deleteSchema = schema.extend({ photos: z.enum(["KEEP", "DELETE"]) });

export const deleteAccount = async (input: z.infer<typeof deleteSchema>): Promise<Refusal | null> =>
  runChange(deleteSchema, input, ({ userId, photos }) => deletion.deleteAccount(userId, photos), { isPageGone: true });
