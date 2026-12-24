// src/features/api.routes.ts
// Mounts every feature's router under /api/v1. Health is mounted in app.ts,
// before the global rate limit. The maintenance gate runs before every feature: while
// maintenance is on, only admins (and logging in / account safety) can change things.
import { Router } from "express";
import { authRouter } from "./auth/auth.routes.ts";
import { emailRouter } from "./email/email.routes.ts";
import { profileRouter } from "./profile/profile.routes.ts";
import { followsRouter } from "./follows/follows.routes.ts";
import { postsRouter } from "./posts/posts.routes.ts";
import { commentsRouter } from "./comments/comments.routes.ts";
import { githubRouter } from "./github/github.routes.ts";
import { opportunitiesRouter } from "./opportunities/opportunities.routes.ts";
import { updatesRouter } from "./updates/updates.routes.ts";
import { adminRouter } from "./admin/admin.routes.ts";
import { appealsRouter } from "./appeals/appeals.routes.ts";
import { siteRouter } from "./site/site.routes.ts";
import { issuesRouter } from "./issues/issues.routes.ts";
import { chatRouter } from "./chat/chat.routes.ts";
import { friendsRouter } from "./friends/friends.routes.ts";
import { notificationsRouter } from "./notifications/notifications.routes.ts";
import { learnRouter } from "./learn/learn.routes.ts";
import { blockWritesDuringMaintenance } from "./site/site.middleware.ts";

export const apiRouter: Router = Router();

apiRouter.use(blockWritesDuringMaintenance);

apiRouter.use("/site", siteRouter);
apiRouter.use("/auth", authRouter);
apiRouter.use("/email", emailRouter);
apiRouter.use("/profile", profileRouter);
apiRouter.use("/follows", followsRouter);
apiRouter.use("/posts", postsRouter);
apiRouter.use("/comments", commentsRouter);
apiRouter.use("/github", githubRouter);
apiRouter.use("/opportunities", opportunitiesRouter);
apiRouter.use("/updates", updatesRouter);
apiRouter.use("/admin", adminRouter);
apiRouter.use("/appeals", appealsRouter);
apiRouter.use("/issue-reports", issuesRouter);
apiRouter.use("/chat", chatRouter);
apiRouter.use("/friends", friendsRouter);
apiRouter.use("/notifications", notificationsRouter);
apiRouter.use("/learn", learnRouter);
