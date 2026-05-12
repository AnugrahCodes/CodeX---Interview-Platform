import { mutation, query } from "./_generated/server";
import { v } from "convex/values";

const normalizeEmail = (email: string) => email.trim().toLowerCase();

type InterviewAccess = {
  candidateId: string;
  candidateEmail?: string;
  interviewerIds: string[];
};

type Identity = {
  subject: string;
  email?: string;
};

const canAccessInterview = (interview: InterviewAccess, identity: Identity) => {
  const normalizedUserEmail = normalizeEmail(identity.email || "");
  const normalizedCandidateEmail = interview.candidateEmail ? normalizeEmail(interview.candidateEmail) : "";

  return (
    interview.candidateId === identity.subject ||
    interview.interviewerIds.includes(identity.subject) ||
    (normalizedUserEmail.length > 0 && normalizedCandidateEmail === normalizedUserEmail)
  );
};

const getInterviewByRoomId = async (ctx: any, roomId: string) => {
  return await ctx.db
    .query("interviews")
    .withIndex("by_stream_call_id", (q: any) => q.eq("streamCallId", roomId))
    .first();
};

export const getSessionByRoomId = query({
  args: { roomId: v.string() },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;

    return await ctx.db
      .query("codeSessions")
      .withIndex("by_room_id", (q) => q.eq("roomId", args.roomId))
      .first();
  },
});

export const getProblemVisibilityByRoomId = query({
  args: { roomId: v.string() },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;

    const interview = await getInterviewByRoomId(ctx, args.roomId);
    if (!interview || !canAccessInterview(interview, identity)) {
      return null;
    }

    return await ctx.db
      .query("problemVisibilityStates")
      .withIndex("by_room_id", (q) => q.eq("roomId", args.roomId))
      .first();
  },
});

export const upsertSession = mutation({
  args: {
    roomId: v.string(),
    questionId: v.string(),
    language: v.union(v.literal("javascript"), v.literal("python"), v.literal("java")),
    code: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");

    const existing = await ctx.db
      .query("codeSessions")
      .withIndex("by_room_id", (q) => q.eq("roomId", args.roomId))
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        questionId: args.questionId,
        language: args.language,
        code: args.code,
        updatedBy: identity.subject,
        updatedAt: Date.now(),
      });
      return existing._id;
    }

    return await ctx.db.insert("codeSessions", {
      roomId: args.roomId,
      questionId: args.questionId,
      language: args.language,
      code: args.code,
      updatedBy: identity.subject,
      updatedAt: Date.now(),
    });
  },
});

export const setProblemVisibility = mutation({
  args: {
    roomId: v.string(),
    isVisible: v.boolean(),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Unauthorized");

    const currentUser = await ctx.db
      .query("users")
      .withIndex("by_clerk_id", (q) => q.eq("clerkId", identity.subject))
      .first();

    if (!currentUser || currentUser.role !== "interviewer") {
      throw new Error("Only interviewers can change problem visibility");
    }

    const interview = await getInterviewByRoomId(ctx, args.roomId);
    if (!interview) {
      throw new Error("Interview not found");
    }

    if (!interview.interviewerIds.includes(identity.subject)) {
      throw new Error("Not allowed to change problem visibility for this interview");
    }

    const existing = await ctx.db
      .query("problemVisibilityStates")
      .withIndex("by_room_id", (q) => q.eq("roomId", args.roomId))
      .first();

    const nextState = {
      roomId: args.roomId,
      isVisible: args.isVisible,
      updatedBy: identity.subject,
      updatedAt: Date.now(),
    };

    if (existing) {
      await ctx.db.patch(existing._id, nextState);
      return existing._id;
    }

    return await ctx.db.insert("problemVisibilityStates", nextState);
  },
});
