import { ConvexError, v } from "convex/values";
import { internalMutation } from "./_generated/server";

/**
 * A cap on the emails one account can have soniroll send to other people (lesson invites, offered
 * lesson times). Those carry the sender's own words to an address they typed, so without a cap
 * anyone could use noreply@soniroll.com to send mail in bulk (and get it marked as spam).
 */

const PER_HOUR = 20;
const PER_DAY = 50;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Counts one email for `userId`, or throws (sending nothing) when they've sent their share. */
export const take = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    const now = Date.now();
    const recent = await ctx.db
      .query("sentEmails")
      .withIndex("by_user_at", (q) => q.eq("userId", userId).gt("at", now - DAY))
      .collect();
    if (recent.length >= PER_DAY || recent.filter((r) => r.at > now - HOUR).length >= PER_HOUR) {
      throw new ConvexError("You've sent a lot of emails today. Copy the link and send it yourself, or try again later.");
    }
    await ctx.db.insert("sentEmails", { userId, at: now });
    // Older rows aren't needed any more.
    for (const old of await ctx.db
      .query("sentEmails")
      .withIndex("by_user_at", (q) => q.eq("userId", userId).lte("at", now - DAY))
      .take(50))
      await ctx.db.delete(old._id);
  },
});
