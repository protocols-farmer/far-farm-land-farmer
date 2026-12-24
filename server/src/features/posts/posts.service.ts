// src/features/posts/posts.service.ts
//
// Moderation: a row with removed_at set was removed by an admin (see
// features/admin). Every public query here leaves it out, for its author too; only
// the /admin API shows it. Keep "removed_at IS NULL" in any new query.
//
// Database and Cloudinary work of the posts feature. Expected outcomes are RETURNED as
// { outcome: "..." }; only unexpected failures are THROWN.
//
// Posts of banned accounts (ban still running) are hidden everywhere, like their
// profile: they don't appear in lists or tags, can't be opened, liked, saved, shared or
// viewed. Their author (and moderators) can still edit or delete them.
//
// Posts outlive their author: when an account is deleted its posts stay, with
// author_id NULL, and are sent with author: null ("Deleted user"). Nobody can edit them
// any more (only a super admin); moderators can still delete them.
// While an account is only SCHEDULED for deletion (users.delete_after set), the author
// join leaves that user out ("AND u.delete_after IS NULL"), so the posts already read as
// "Deleted user"; keeping the account brings the name back.
//
// Drafts (published_at NULL) exist only for their author: everyone else gets "not
// found" for them everywhere. Nobody (not even the author) can like, save, share,
// view-count or comment on a draft. Publishing is one-way.
//
// Pictures INSIDE the content are uploaded on their own (POST /posts/content-images)
// and tracked in post_content_images: saving a post claims the ones its content shows,
// an edit deletes the ones it no longer shows, deleting the post deletes them all.
// A guide's steps and sections (guide.service.ts) claim theirs into the same post, so
// a picture is only deleted once NO part of the post shows it.
//
// Like and save COUNTERS (post_stats) are kept by database triggers on post_likes and
// post_saves, so they stay right even when a deleted account takes its likes with it.
// The code here only inserts or deletes the like / save row, then reads the count.
//
// Images: uploaded to Cloudinary BEFORE the database transaction (an upload can take
// seconds; a transaction must not stay open that long). If the transaction then fails,
// the new uploads are deleted again. Images removed from a post are deleted from
// Cloudinary AFTER the commit. A failed Cloudinary delete is logged with the public_id
// for manual cleanup.
import { notifyActivity, withdrawActivity } from "../notifications/notifications.service.ts";
import { inspect } from "node:util";
import type { UploadApiResponse } from "cloudinary";
import { pool } from "../../db/psql.ts";
import { cloudinary, CLOUDINARY_DESTROY_OPTIONS, cloudinaryAgent } from "../../db/cloudinary.ts";
import { CLOUDINARY_FOLDER } from "../../config/env.ts";
import type { UserRole } from "../auth/auth.types.ts";
import {
  CONTENT_IMAGES_SUBFOLDER,
  PG_FOREIGN_KEY_VIOLATION,
  POST_LIST_RESULT_CAP,
  POST_IMAGE_MAX_DIMENSION,
  POST_IMAGES_MAX_COUNT,
  POST_IMAGES_MIN_COUNT,
  POST_IMAGES_SUBFOLDER,
  ROLES_THAT_CAN_DELETE_ANY_POST,
  ROLES_THAT_CAN_EDIT_ANY_POST,
  TAG_LIST_MAX_SIZE,
  TOP_WEEK_DAYS,
  TOP_WEEK_LIMIT,
  TOP_WEEK_POINTS_PER_COMMENT,
  TOP_WEEK_POINTS_PER_LIKE,
  TOP_WEEK_POINTS_PER_SAVE,
  UNCLAIMED_CONTENT_IMAGE_MAX_AGE_HOURS,
} from "./posts.types.ts";
import type {
  TopWeek,
  TopWeekPost,
  CreatePostResult,
  DeletePostResult,
  GetPostResult,
  IncomingPostImage,
  LikeResult,
  NewPostInput,
  PostCategory,
  PostChangesInput,
  PostDetail,
  PostImage,
  PostListCursor,
  PostListFilters,
  PostListPage,
  PostListTotal,
  PostStatus,
  PostSummary,
  PublishPostResult,
  SaveResult,
  SharePlatform,
  ShareResult,
  TagCount,
  UpdatePostResult,
  UploadContentImageResult,
  UploadedPostImage,
  ViewResult,
} from "./posts.types.ts";

type PostDetailRow = {
  id: string;
  category: PostCategory;
  title: string;
  description: string;
  content: string;
  external_link: string | null;
  github_link: string | null;
  // NULL = draft.
  published_at: string | null;
  created_at: string;
  updated_at: string;
  // All NULL when the author deleted their account.
  author_id: string | null;
  author_username: string | null;
  author_display_name: string | null;
  author_avatar_url: string | null;
  likes_count: string;
  saves_count: string;
  shares_count: string;
  views_count: string;
  comments_count: string;
  tags: string[];
  images: PostImage[];
  viewer_liked: boolean;
  viewer_saved: boolean;
};

type PostSummaryRow = {
  id: string;
  category: PostCategory;
  title: string;
  description: string;
  external_link: string | null;
  github_link: string | null;
  // NULL = draft.
  published_at: string | null;
  created_at: string;
  updated_at: string;
  // The date the list is sorted by (publish date, or creation date for drafts), as
  // exact text for the cursor.
  sort_date: string;
  // The value the list is sorted by for relevance, most-liked and most-discussed
  // (NULL for the other sorts), for the cursor.
  score: number | null;
  // All NULL when the author deleted their account.
  author_id: string | null;
  author_username: string | null;
  author_display_name: string | null;
  author_avatar_url: string | null;
  likes_count: string;
  saves_count: string;
  shares_count: string;
  views_count: string;
  comments_count: string;
  tags: string[];
  images: PostImage[];
  viewer_liked: boolean;
  viewer_saved: boolean;
};

// ===========================================================================
// GET /posts/:postId
// ===========================================================================
export const getPost = async (
  postId: string,
  viewerId: string | null,
): Promise<GetPostResult> => {
  let result;
  try {
    result = await pool.query<PostDetailRow>(
      `SELECT p.id,
              p.category,
              p.title,
              p.description,
              p.content,
              p.external_link,
              p.github_link,
              to_char(p.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
              to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(p.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
              u.id AS author_id,
              u.username AS author_username,
              u.display_name AS author_display_name,
              u.avatar_url AS author_avatar_url,
              s.likes_count,
              s.saves_count,
              s.shares_count,
              s.views_count,
              s.comments_count,
              ARRAY(
                SELECT t.name
                  FROM post_tags pt
                  JOIN tags t ON t.id = pt.tag_id
                 WHERE pt.post_id = p.id
                 ORDER BY t.name
              ) AS tags,
              COALESCE(
                (SELECT json_agg(
                          json_build_object(
                            'id', i.id,
                            'url', i.url,
                            'width', i.width,
                            'height', i.height,
                            'position', i.position
                          )
                          ORDER BY i.position
                        )
                   FROM post_images i
                  WHERE i.post_id = p.id),
                '[]'::json
              ) AS images,
              EXISTS (SELECT 1 FROM post_likes l WHERE l.user_id = $2::uuid AND l.post_id = p.id) AS viewer_liked,
              EXISTS (SELECT 1 FROM post_saves sv WHERE sv.user_id = $2::uuid AND sv.post_id = p.id) AS viewer_saved
         FROM posts p
         LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
         JOIN post_stats s ON s.post_id = p.id
        WHERE p.id = $1
          AND p.removed_at IS NULL
          AND (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
          -- A draft exists only for its author.
          AND (p.published_at IS NOT NULL OR p.author_id = $2::uuid)`,
      [postId, viewerId],
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_GET] Reading post ${postId} (viewer ${String(viewerId)}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return { outcome: "post_not_found" };
  }

  let viewer = null;
  if (viewerId !== null) {
    viewer = { liked: row.viewer_liked, saved: row.viewer_saved };
  }

  // "Deleted user": the post stays, the person doesn't.
  let author = null;
  if (row.author_id !== null && row.author_username !== null && row.author_display_name !== null) {
    author = {
      id: row.author_id,
      username: row.author_username,
      displayName: row.author_display_name,
      avatarUrl: row.author_avatar_url,
    };
  }

  let status: PostStatus = "published";
  if (row.published_at === null) {
    status = "draft";
  }

  const post: PostDetail = {
    id: row.id,
    category: row.category,
    title: row.title,
    description: row.description,
    content: row.content,
    externalLink: row.external_link,
    githubLink: row.github_link,
    author: author,
    tags: row.tags,
    images: row.images,
    counts: {
      likes: Number(row.likes_count),
      saves: Number(row.saves_count),
      shares: Number(row.shares_count),
      views: Number(row.views_count),
      comments: Number(row.comments_count),
    },
    viewer: viewer,
    status: status,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };

  return { outcome: "found", post: post };
};

// ===========================================================================
// GET /posts/top-week   (the home page's "Top of the week")
// ===========================================================================
// Counts, per post, the likes, saves and comments made in the last TOP_WEEK_DAYS days
// by anyone but the author, turns them into points (TOP_WEEK_POINTS_PER_*) and keeps
// the best TOP_WEEK_LIMIT. A like taken back is gone from post_likes, so it doesn't
// count. Deleted and removed comments don't count. Ties: the newer post first.
// Views have no date per view (only a running total), so they are left out.
type TopWeekRow = {
  id: string;
  category: PostCategory;
  title: string;
  description: string;
  external_link: string | null;
  github_link: string | null;
  published_at: string;
  created_at: string;
  updated_at: string;
  author_id: string | null;
  author_username: string | null;
  author_display_name: string | null;
  author_avatar_url: string | null;
  likes_count: string;
  saves_count: string;
  shares_count: string;
  views_count: string;
  comments_count: string;
  tags: string[];
  images: PostImage[];
  week_likes: string;
  week_saves: string;
  week_comments: string;
  week_points: string;
  since: string;
  until: string;
};

export const getTopOfTheWeek = async (): Promise<TopWeek> => {
  let result;
  try {
    result = await pool.query<TopWeekRow>(
      `WITH bounds AS (
         SELECT now() AS until, now() - make_interval(days => $1) AS since
       ),
       activity AS (
         SELECT l.post_id, 1 AS likes, 0 AS saves, 0 AS comments
           FROM post_likes l
           JOIN posts p ON p.id = l.post_id
          WHERE l.created_at > (SELECT since FROM bounds)
            AND l.user_id IS DISTINCT FROM p.author_id
         UNION ALL
         SELECT sv.post_id, 0, 1, 0
           FROM post_saves sv
           JOIN posts p ON p.id = sv.post_id
          WHERE sv.created_at > (SELECT since FROM bounds)
            AND sv.user_id IS DISTINCT FROM p.author_id
         UNION ALL
         SELECT c.post_id, 0, 0, 1
           FROM comments c
           JOIN posts p ON p.id = c.post_id
          WHERE c.created_at > (SELECT since FROM bounds)
            AND c.deleted_at IS NULL
            AND c.removed_at IS NULL
            AND c.author_id IS DISTINCT FROM p.author_id
       ),
       week AS (
         SELECT post_id,
                sum(likes) AS likes,
                sum(saves) AS saves,
                sum(comments) AS comments,
                sum(likes) * $2 + sum(saves) * $3 + sum(comments) * $4 AS points
           FROM activity
          GROUP BY post_id
       )
       SELECT p.id,
              p.category,
              p.title,
              p.description,
              p.external_link,
              p.github_link,
              to_char(p.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
              to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(p.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
              u.id AS author_id,
              u.username AS author_username,
              u.display_name AS author_display_name,
              u.avatar_url AS author_avatar_url,
              s.likes_count,
              s.saves_count,
              s.shares_count,
              s.views_count,
              s.comments_count,
              ARRAY(
                SELECT t.name
                  FROM post_tags pt
                  JOIN tags t ON t.id = pt.tag_id
                 WHERE pt.post_id = p.id
                 ORDER BY t.name
              ) AS tags,
              COALESCE(
                (SELECT json_agg(
                          json_build_object(
                            'id', i.id,
                            'url', i.url,
                            'width', i.width,
                            'height', i.height,
                            'position', i.position
                          )
                          ORDER BY i.position
                        )
                   FROM post_images i
                  WHERE i.post_id = p.id),
                '[]'::json
              ) AS images,
              w.likes AS week_likes,
              w.saves AS week_saves,
              w.comments AS week_comments,
              w.points AS week_points,
              to_char((SELECT since FROM bounds) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS since,
              to_char((SELECT until FROM bounds) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS until
         FROM week w
         JOIN posts p ON p.id = w.post_id
         LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
         JOIN post_stats s ON s.post_id = p.id
        WHERE p.published_at IS NOT NULL
          AND p.removed_at IS NULL
          AND (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
        ORDER BY w.points DESC, p.published_at DESC, p.id DESC
        LIMIT $5`,
      [
        TOP_WEEK_DAYS,
        TOP_WEEK_POINTS_PER_LIKE,
        TOP_WEEK_POINTS_PER_SAVE,
        TOP_WEEK_POINTS_PER_COMMENT,
        TOP_WEEK_LIMIT,
      ],
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_TOP_WEEK] Counting the top posts of the week failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const posts: TopWeekPost[] = [];
  for (const row of result.rows) {
    let author = null;
    if (row.author_id !== null && row.author_username !== null && row.author_display_name !== null) {
      author = {
        id: row.author_id,
        username: row.author_username,
        displayName: row.author_display_name,
        avatarUrl: row.author_avatar_url,
      };
    }
    posts.push({
      id: row.id,
      category: row.category,
      title: row.title,
      description: row.description,
      externalLink: row.external_link,
      githubLink: row.github_link,
      author: author,
      tags: row.tags,
      images: row.images,
      counts: {
        likes: Number(row.likes_count),
        saves: Number(row.saves_count),
        shares: Number(row.shares_count),
        views: Number(row.views_count),
        comments: Number(row.comments_count),
      },
      status: "published",
      publishedAt: row.published_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      week: {
        likes: Number(row.week_likes),
        saves: Number(row.week_saves),
        comments: Number(row.week_comments),
        points: Number(row.week_points),
      },
    });
  }

  // With no activity there are no rows: the window is worked out here instead.
  let since = new Date(Date.now() - TOP_WEEK_DAYS * 24 * 60 * 60 * 1000).toISOString();
  let until = new Date().toISOString();
  const firstRow = result.rows[0];
  if (firstRow !== undefined) {
    since = firstRow.since;
    until = firstRow.until;
  }

  return { posts: posts, since: since, until: until };
};

// ===========================================================================
// GET /posts   (feed, search, filters, liked, saved)
// ===========================================================================
// One SQL text per sort order. Every sort uses keyset pagination (the cursor holds the
// last row's sort values, never an OFFSET), so page 1 and page 80 cost the same.
//
// Search (search_post_ids in the migration 20261217190000_improve_post_search.sql):
//   * full text over title, tags, description and content: whole words, prefixes
//     ("java" finds "javascript") and word roots ("watering" finds "water");
//   * small typos in titles ("javscript"), when the text finds fewer than 12 posts;
//   * author names ("john" finds posts by John Doe).
// Each reads its own index, so a search never reads the whole posts table.
//
// "Best match" (relevance) can't walk an index in score order: every match has to be
// scored first. So it scores a shortlist, the newest POST_LIST_RESULT_CAP matches, and
// sorts those. The cost stays flat however common the searched word is.
export const listPosts = async (
  filters: PostListFilters,
  viewerId: string | null,
  cursor: PostListCursor | null,
  limit: number,
): Promise<PostListPage> => {
  // Published lists are sorted by the publish date; the drafts list (which has none)
  // by the date the draft was started. Each matches a partial index of the posts table.
  // Only these two fixed column names ever go into the SQL text.
  let dateColumn = "p.published_at";
  if (filters.scope === "drafts") {
    dateColumn = "p.created_at";
  }

  // The score of the row, kept in the cursor: the rank for "Best match", the count for
  // "Most liked" and "Most discussed", nothing for the other sorts. Fixed SQL only.
  let scoreColumn = "NULL::float8";
  let rankedJoin = "";
  if (filters.sort === "relevance") {
    scoreColumn = "r.score";
    rankedJoin = "JOIN ranked r ON r.id = p.id";
  }
  if (filters.sort === "most-liked") {
    scoreColumn = "s.likes_count::float8";
  }
  if (filters.sort === "most-discussed") {
    scoreColumn = "s.comments_count::float8";
  }

  const selectColumns = `
       SELECT p.id,
              p.category,
              p.title,
              p.description,
              p.external_link,
              p.github_link,
              to_char(p.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at,
              to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              to_char(p.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
              to_char(${dateColumn} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_date,
              ${scoreColumn} AS score,
              u.id AS author_id,
              u.username AS author_username,
              u.display_name AS author_display_name,
              u.avatar_url AS author_avatar_url,
              s.likes_count,
              s.saves_count,
              s.shares_count,
              s.views_count,
              s.comments_count,
              ARRAY(
                SELECT t.name
                  FROM post_tags pt
                  JOIN tags t ON t.id = pt.tag_id
                 WHERE pt.post_id = p.id
                 ORDER BY t.name
              ) AS tags,
              COALESCE(
                (SELECT json_agg(
                          json_build_object(
                            'id', i.id,
                            'url', i.url,
                            'width', i.width,
                            'height', i.height,
                            'position', i.position
                          )
                          ORDER BY i.position
                        )
                   FROM post_images i
                  WHERE i.post_id = p.id),
                '[]'::json
              ) AS images,
              EXISTS (SELECT 1 FROM post_likes l WHERE l.user_id = $1::uuid AND l.post_id = p.id) AS viewer_liked,
              EXISTS (SELECT 1 FROM post_saves sv WHERE sv.user_id = $1::uuid AND sv.post_id = p.id) AS viewer_saved
         FROM posts p
         LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
         JOIN post_stats s ON s.post_id = p.id
         ${rankedJoin}`;

  // $1 viewer, $2 scope, $3 category, $4 author, $5 search, $6 tags, $7 tag mode.
  // Drafts appear only in the drafts list, and only the viewer's own.
  const filterConditions = `
        WHERE p.removed_at IS NULL
          AND (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
          AND (
            ($2::text <> 'drafts' AND p.published_at IS NOT NULL)
            OR ($2::text = 'drafts' AND p.published_at IS NULL AND p.author_id = $1::uuid)
          )
          AND ($2::text <> 'liked' OR EXISTS (SELECT 1 FROM post_likes l2 WHERE l2.user_id = $1::uuid AND l2.post_id = p.id))
          AND ($2::text <> 'saved' OR EXISTS (SELECT 1 FROM post_saves s2 WHERE s2.user_id = $1::uuid AND s2.post_id = p.id))
          AND ($3::text IS NULL OR p.category = $3::text)
          AND ($4::uuid IS NULL OR p.author_id = $4::uuid)
          AND ($5::text IS NULL OR p.id IN (SELECT sp.post_id FROM search_post_ids($5::text) sp))
          AND (
            cardinality($6::text[]) = 0
            OR (
              $7::text = 'any'
              AND EXISTS (SELECT 1
                            FROM post_tags pt2
                            JOIN tags t2 ON t2.id = pt2.tag_id
                           WHERE pt2.post_id = p.id
                             AND t2.name = ANY ($6::text[]))
            )
            OR (
              $7::text = 'all'
              AND (SELECT count(*)
                     FROM post_tags pt2
                     JOIN tags t2 ON t2.id = pt2.tag_id
                    WHERE pt2.post_id = p.id
                      AND t2.name = ANY ($6::text[])) = cardinality($6::text[])
            )
          )`;

  const filterParams = [
    viewerId,
    filters.scope,
    filters.category,
    filters.authorId,
    filters.search,
    filters.tags,
    filters.tagMode,
  ];

  let cursorSortDate = null;
  let cursorTitle = null;
  let cursorScore = null;
  let cursorId = null;
  if (cursor !== null) {
    cursorSortDate = cursor.sortDate;
    cursorTitle = cursor.title;
    cursorScore = cursor.score;
    cursorId = cursor.id;
  }

  // "Best match" ranks every page with the moment the first page was ranked.
  let rankedAt = new Date().toISOString();
  if (cursor !== null && cursor.rankedAt !== null) {
    rankedAt = cursor.rankedAt;
  }

  let sql = "";
  let params: unknown[] = [];

  if (filters.sort === "relevance") {
    // The score, highest first:
    //   text match     ts_rank: title (A) > tags (B) > description (C) > content (D),
    //                  divided by 1 + log(length) so long posts don't win by size alone;
    //   title match    up to 0.6: how closely the search matches words of the title
    //                  (also what lifts a title with a small typo);
    //   exact words    0.25 when every word is there as typed (a post tagged "java" beats
    //                  one that only has "javascript");
    //   author match   0.3 when the search matches the author's name;
    //   popularity     a small, slowly growing boost: ln(1 + likes + saves + 2 x comments);
    //   recency        up to 0.15, halved for a post a month old, fading after that.
    sql = `
      WITH shortlist AS (
        SELECT p.id
          FROM posts p
          LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
        ${filterConditions}
         ORDER BY ${dateColumn} DESC, p.id DESC
         LIMIT $11
      ),
      ranked AS (
        SELECT p.id,
               ts_rank(p.search_vector, post_search_query($5::text), 1)::float8
               + 0.6 * word_similarity($5::text, p.title)::float8
               + CASE WHEN p.search_vector @@ plainto_tsquery('simple', $5::text) THEN 0.25 ELSE 0 END
               + CASE
                   WHEN u.id IS NOT NULL
                    AND user_name_search_vector(u.username, u.display_name) @@ post_search_query($5::text)
                   THEN 0.3
                   ELSE 0
                 END
               + 0.05 * ln(1 + s.likes_count + s.saves_count + 2 * s.comments_count)::float8
               + 0.15 / (1 + GREATEST(0, extract(epoch FROM ($12::timestamptz - ${dateColumn})))::float8 / 2592000)
                 AS score
          FROM shortlist sl
          JOIN posts p ON p.id = sl.id
          JOIN post_stats s ON s.post_id = p.id
          LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
      )
      ${selectColumns}
        WHERE ($9::uuid IS NULL OR (r.score, p.id) < ($8::float8, $9::uuid))
        ORDER BY r.score DESC, p.id DESC
        LIMIT $10`;
    params = [...filterParams, cursorScore, cursorId, limit + 1, POST_LIST_RESULT_CAP, rankedAt];
  }

  if (filters.sort === "newest") {
    sql = `${selectColumns}
      ${filterConditions}
          AND ($8::timestamptz IS NULL OR (${dateColumn}, p.id) < ($8::timestamptz, $9::uuid))
        ORDER BY ${dateColumn} DESC, p.id DESC
        LIMIT $10`;
    params = [...filterParams, cursorSortDate, cursorId, limit + 1];
  }

  if (filters.sort === "oldest") {
    sql = `${selectColumns}
      ${filterConditions}
          AND ($8::timestamptz IS NULL OR (${dateColumn}, p.id) > ($8::timestamptz, $9::uuid))
        ORDER BY ${dateColumn} ASC, p.id ASC
        LIMIT $10`;
    params = [...filterParams, cursorSortDate, cursorId, limit + 1];
  }

  // Counts change while someone scrolls (a like moves a post up): the id breaks ties,
  // and the client drops a post it already shows if one ever comes round again.
  if (filters.sort === "most-liked") {
    sql = `${selectColumns}
      ${filterConditions}
          AND ($9::uuid IS NULL OR (s.likes_count, p.id) < ($8::bigint, $9::uuid))
        ORDER BY s.likes_count DESC, p.id DESC
        LIMIT $10`;
    params = [...filterParams, cursorScore, cursorId, limit + 1];
  }

  if (filters.sort === "most-discussed") {
    sql = `${selectColumns}
      ${filterConditions}
          AND ($9::uuid IS NULL OR (s.comments_count, p.id) < ($8::bigint, $9::uuid))
        ORDER BY s.comments_count DESC, p.id DESC
        LIMIT $10`;
    params = [...filterParams, cursorScore, cursorId, limit + 1];
  }

  if (filters.sort === "title-asc") {
    sql = `${selectColumns}
      ${filterConditions}
          AND ($9::uuid IS NULL OR (p.title, p.id) > ($8::text, $9::uuid))
        ORDER BY p.title ASC, p.id ASC
        LIMIT $10`;
    params = [...filterParams, cursorTitle, cursorId, limit + 1];
  }

  if (filters.sort === "title-desc") {
    sql = `${selectColumns}
      ${filterConditions}
          AND ($9::uuid IS NULL OR (p.title, p.id) < ($8::text, $9::uuid))
        ORDER BY p.title DESC, p.id DESC
        LIMIT $10`;
    params = [...filterParams, cursorTitle, cursorId, limit + 1];
  }

  // The total, only for the first page: counted up to the cap + 1 ("1,000+"), so a
  // list of a million posts costs no more to count than a list of a thousand.
  const countSql = `
      SELECT count(*) AS total
        FROM (SELECT 1
                FROM posts p
                LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
              ${filterConditions}
               LIMIT $8) matches`;
  const countParams = [...filterParams, POST_LIST_RESULT_CAP + 1];

  // One row more than asked, to know whether there is a next page. The page and the
  // total run side by side.
  let result;
  let countResult = null;
  try {
    if (cursor === null) {
      const both = await Promise.all([
        pool.query<PostSummaryRow>(sql, params),
        pool.query<{ total: string }>(countSql, countParams),
      ]);
      result = both[0];
      countResult = both[1];
    } else {
      result = await pool.query<PostSummaryRow>(sql, params);
    }
  } catch (err) {
    process.stderr.write(
      `[POSTS_LIST] Listing posts (viewer ${String(viewerId)}, filters ${JSON.stringify(filters)}, cursor ${JSON.stringify(cursor)}, limit ${limit}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let total: PostListTotal | null = null;
  if (countResult !== null) {
    const countRow = countResult.rows[0];
    let counted = 0;
    if (countRow !== undefined) {
      counted = Number(countRow.total);
    }
    if (counted > POST_LIST_RESULT_CAP) {
      total = { count: POST_LIST_RESULT_CAP, isCapped: true };
    } else {
      total = { count: counted, isCapped: false };
    }
  }

  const hasMore = result.rows.length > limit;
  let rows = result.rows;
  if (hasMore) {
    rows = result.rows.slice(0, limit);
  }

  const posts: PostSummary[] = [];
  for (const row of rows) {
    let viewer = null;
    if (viewerId !== null) {
      viewer = { liked: row.viewer_liked, saved: row.viewer_saved };
    }
    let author = null;
    if (row.author_id !== null && row.author_username !== null && row.author_display_name !== null) {
      author = {
        id: row.author_id,
        username: row.author_username,
        displayName: row.author_display_name,
        avatarUrl: row.author_avatar_url,
      };
    }
    let status: PostStatus = "published";
    if (row.published_at === null) {
      status = "draft";
    }
    posts.push({
      id: row.id,
      category: row.category,
      title: row.title,
      description: row.description,
      externalLink: row.external_link,
      githubLink: row.github_link,
      author: author,
      tags: row.tags,
      images: row.images,
      counts: {
        likes: Number(row.likes_count),
        saves: Number(row.saves_count),
        shares: Number(row.shares_count),
        views: Number(row.views_count),
        comments: Number(row.comments_count),
      },
      viewer: viewer,
      status: status,
      publishedAt: row.published_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  let nextCursor: string | null = null;
  const lastRow = rows[rows.length - 1];
  if (hasMore && lastRow !== undefined) {
    let positionRankedAt = null;
    if (filters.sort === "relevance") {
      positionRankedAt = rankedAt;
    }
    let positionScore = null;
    if (lastRow.score !== null) {
      positionScore = Number(lastRow.score);
    }
    const position: PostListCursor = {
      sort: filters.sort,
      sortDate: lastRow.sort_date,
      title: lastRow.title,
      id: lastRow.id,
      score: positionScore,
      rankedAt: positionRankedAt,
    };
    try {
      nextCursor = Buffer.from(JSON.stringify(position), "utf8").toString("base64url");
    } catch (err) {
      process.stderr.write(
        `[POSTS_LIST] Encoding the next cursor after post ${lastRow.id} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  }

  return { posts: posts, nextCursor: nextCursor, total: total };
};

// ===========================================================================
// GET /posts/tags   (tags of the posts a list would show, most used first)
// ===========================================================================
export const listTags = async (
  scope: PostListFilters["scope"],
  category: PostCategory | null,
  authorId: string | null,
  viewerId: string | null,
): Promise<TagCount[]> => {
  let result;
  try {
    result = await pool.query<{ name: string; posts_count: string }>(
      `SELECT t.name, count(*) AS posts_count
         FROM post_tags pt
         JOIN tags t ON t.id = pt.tag_id
         JOIN posts p ON p.id = pt.post_id
         LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
        WHERE p.removed_at IS NULL
          AND (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
          AND (
            ($2::text <> 'drafts' AND p.published_at IS NOT NULL)
            OR ($2::text = 'drafts' AND p.published_at IS NULL AND p.author_id = $1::uuid)
          )
          AND ($2::text <> 'liked' OR EXISTS (SELECT 1 FROM post_likes l WHERE l.user_id = $1::uuid AND l.post_id = p.id))
          AND ($2::text <> 'saved' OR EXISTS (SELECT 1 FROM post_saves sv WHERE sv.user_id = $1::uuid AND sv.post_id = p.id))
          AND ($3::text IS NULL OR p.category = $3::text)
          AND ($4::uuid IS NULL OR p.author_id = $4::uuid)
        GROUP BY t.name
        ORDER BY posts_count DESC, t.name ASC
        LIMIT $5`,
      [viewerId, scope, category, authorId, TAG_LIST_MAX_SIZE],
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_TAGS] Listing tags (scope ${scope}, category ${String(category)}, author ${String(authorId)}, viewer ${String(viewerId)}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const tags: TagCount[] = [];
  for (const row of result.rows) {
    tags.push({ name: row.name, postsCount: Number(row.posts_count) });
  }
  return tags;
};

// ===========================================================================
// POST /posts
// ===========================================================================
export const createPost = async (
  authorId: string,
  input: NewPostInput,
  images: IncomingPostImage[],
): Promise<CreatePostResult> => {
  // --- 1. Upload every image to Cloudinary, in parallel ---------------------------
  const uploadPromises: Promise<UploadApiResponse>[] = [];
  for (const image of images) {
    // Starting an upload can throw before any promise exists (bad options, SDK bug).
    try {
      const base64Image = image.buffer.toString("base64");
      uploadPromises.push(
        cloudinary.uploader.upload(`data:${image.contentType};base64,${base64Image}`, {
          agent: cloudinaryAgent,
          folder: `${CLOUDINARY_FOLDER}/${POST_IMAGES_SUBFOLDER}`,
          resource_type: "image",
          allowed_formats: ["jpg", "png", "webp"],
          transformation: [
            {
              width: POST_IMAGE_MAX_DIMENSION,
              height: POST_IMAGE_MAX_DIMENSION,
              crop: "limit",
              quality: "auto",
            },
          ],
        }),
      );
    } catch (err) {
      process.stderr.write(
        `[POSTS_CREATE] Encoding or starting the upload of an image of user ${authorId} (${image.buffer.length} bytes) failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  }

  let uploadResults;
  try {
    uploadResults = await Promise.allSettled(uploadPromises);
  } catch (err) {
    process.stderr.write(
      `[POSTS_CREATE] Waiting for the image uploads of user ${authorId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const uploaded: UploadedPostImage[] = [];
  let anyUploadFailed = false;
  let anyImageUnreadable = false;
  for (const uploadResult of uploadResults) {
    if (uploadResult.status === "fulfilled") {
      uploaded.push({
        url: uploadResult.value.secure_url,
        publicId: uploadResult.value.public_id,
        width: uploadResult.value.width,
        height: uploadResult.value.height,
      });
    } else {
      anyUploadFailed = true;
      const reason: unknown = uploadResult.reason;
      process.stderr.write(
        `[POSTS_CREATE] Cloudinary upload of an image of user ${authorId} failed: ${inspect(reason, { depth: null })}\n`,
      );
      // Cloudinary answers 400 when the file is not a readable image.
      if (
        typeof reason === "object" &&
        reason !== null &&
        "http_code" in reason &&
        reason.http_code === 400
      ) {
        anyImageUnreadable = true;
      }
    }
  }

  if (anyUploadFailed) {
    // The post is not created: remove the images that did upload.
    const cleanupPromises = [];
    for (const image of uploaded) {
      cleanupPromises.push(
        cloudinary.uploader.destroy(image.publicId, CLOUDINARY_DESTROY_OPTIONS),
      );
    }
    let cleanupResults;
    try {
      cleanupResults = await Promise.allSettled(cleanupPromises);
    } catch (err) {
      process.stderr.write(
        `[POSTS_CREATE] Waiting for the cleanup of partial uploads of user ${authorId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    for (let index = 0; index < cleanupResults.length; index++) {
      const cleanupResult = cleanupResults[index];
      const image = uploaded[index];
      if (cleanupResult !== undefined && cleanupResult.status === "rejected") {
        process.stderr.write(
          `[POSTS_CREATE] Deleting the partial upload ${String(image?.publicId)} of user ${authorId} failed, it is now an orphan in Cloudinary: ${inspect(cleanupResult.reason, { depth: null })}\n`,
        );
      }
    }

    if (anyImageUnreadable) {
      return { outcome: "invalid_image" };
    }
    return { outcome: "upload_failed" };
  }

  // --- 2. Save the post, its stats row, images and tags in one transaction --------
  const imageUrls: string[] = [];
  const imagePublicIds: string[] = [];
  const imageWidths: number[] = [];
  const imageHeights: number[] = [];
  for (const image of uploaded) {
    imageUrls.push(image.url);
    imagePublicIds.push(image.publicId);
    imageWidths.push(image.width);
    imageHeights.push(image.height);
  }

  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[POSTS_CREATE] Getting a database connection to save the post of user ${authorId} failed: ${inspect(err, { depth: null })}\n`,
    );
    // Same cleanup as below: the uploads belong to a post that will never exist.
    const cleanupPromises = [];
    for (const image of uploaded) {
      cleanupPromises.push(
        cloudinary.uploader.destroy(image.publicId, CLOUDINARY_DESTROY_OPTIONS),
      );
    }
    let cleanupResults;
    try {
      cleanupResults = await Promise.allSettled(cleanupPromises);
    } catch (cleanupErr) {
      process.stderr.write(
        `[POSTS_CREATE] Waiting for the cleanup of the uploads of user ${authorId} failed: ${inspect(cleanupErr, { depth: null })}\n`,
      );
      throw err;
    }
    for (let index = 0; index < cleanupResults.length; index++) {
      const cleanupResult = cleanupResults[index];
      const image = uploaded[index];
      if (cleanupResult !== undefined && cleanupResult.status === "rejected") {
        process.stderr.write(
          `[POSTS_CREATE] Deleting the upload ${String(image?.publicId)} of user ${authorId} failed, it is now an orphan in Cloudinary: ${inspect(cleanupResult.reason, { depth: null })}\n`,
        );
      }
    }
    throw err;
  }

  let postId = "";
  let authorMissing = false;
  try {
    try {
      await client.query("BEGIN");

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO posts (author_id, category, title, description, content, external_link, github_link, published_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $8::boolean THEN now() ELSE NULL END)
         RETURNING id`,
        [
          authorId,
          input.category,
          input.title,
          input.description,
          input.content,
          input.externalLink,
          input.githubLink,
          input.status === "published",
        ],
      );
      const insertedRow = inserted.rows[0];
      if (insertedRow === undefined) {
        throw new Error("INSERT INTO posts returned no row.");
      }
      postId = insertedRow.id;

      await client.query("INSERT INTO post_stats (post_id) VALUES ($1)", [postId]);

      // Position = order of the files in the request (0 = cover).
      await client.query(
        `INSERT INTO post_images (post_id, url, public_id, width, height, position)
         SELECT $1, img.url, img.public_id, img.width, img.height, img.ord - 1
           FROM unnest($2::text[], $3::text[], $4::int[], $5::int[])
                WITH ORDINALITY AS img(url, public_id, width, height, ord)`,
        [postId, imageUrls, imagePublicIds, imageWidths, imageHeights],
      );

      // Create the tags nobody used yet, then link all of them.
      await client.query(
        `INSERT INTO tags (name)
         SELECT unnest($1::text[])
         ON CONFLICT (name) DO NOTHING`,
        [input.tags],
      );
      await client.query(
        `INSERT INTO post_tags (post_id, tag_id)
         SELECT $1, t.id FROM tags t WHERE t.name = ANY ($2::text[])`,
        [postId, input.tags],
      );

      // The pictures the author pasted into the content (uploaded a moment ago) now
      // belong to this post. Pictures uploaded by someone else, or hosted elsewhere,
      // stay as they are.
      await client.query(
        `UPDATE post_content_images
            SET post_id = $1
          WHERE post_id IS NULL
            AND uploader_id = $2
            AND url = ANY ($3::text[])`,
        [postId, authorId, input.contentImageUrls],
      );

      await client.query("COMMIT");
    } catch (err) {
      process.stderr.write(
        `[POSTS_CREATE] Saving the post of user ${authorId} failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[POSTS_CREATE] ROLLBACK failed for user ${authorId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }

      // The post was not saved: its uploads would be orphans.
      const cleanupPromises = [];
      for (const image of uploaded) {
        cleanupPromises.push(
          cloudinary.uploader.destroy(image.publicId, CLOUDINARY_DESTROY_OPTIONS),
        );
      }
      let cleanupResults;
      try {
        cleanupResults = await Promise.allSettled(cleanupPromises);
      } catch (cleanupErr) {
        process.stderr.write(
          `[POSTS_CREATE] Waiting for the cleanup of the uploads of user ${authorId} failed: ${inspect(cleanupErr, { depth: null })}\n`,
        );
        throw err;
      }
      for (let index = 0; index < cleanupResults.length; index++) {
        const cleanupResult = cleanupResults[index];
        const image = uploaded[index];
        if (cleanupResult !== undefined && cleanupResult.status === "rejected") {
          process.stderr.write(
            `[POSTS_CREATE] Deleting the upload ${String(image?.publicId)} of user ${authorId} failed, it is now an orphan in Cloudinary: ${inspect(cleanupResult.reason, { depth: null })}\n`,
          );
        }
      }

      const code = (err as { code?: unknown }).code;
      if (code === PG_FOREIGN_KEY_VIOLATION) {
        // The account was deleted a moment ago.
        authorMissing = true;
      } else {
        throw err;
      }
    }
  } finally {
    client.release();
  }

  if (authorMissing) {
    return { outcome: "author_not_found" };
  }

  // --- 3. Read it back in the same shape every other endpoint sends ---------------
  let readBack;
  try {
    readBack = await getPost(postId, authorId);
  } catch (err) {
    process.stderr.write(
      `[POSTS_CREATE] Reading back the new post ${postId} of user ${authorId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (readBack.outcome !== "found") {
    throw new Error(`The new post ${postId} of user ${authorId} could not be read back.`);
  }

  return { outcome: "created", post: readBack.post };
};

// ===========================================================================
// PATCH /posts/:postId
// ===========================================================================
export const updatePost = async (
  userId: string,
  role: UserRole,
  postId: string,
  changes: PostChangesInput,
  newImages: IncomingPostImage[],
): Promise<UpdatePostResult> => {
  // --- 1. Check the post and the permission BEFORE uploading anything -------------
  let current;
  try {
    current = await pool.query<{ author_id: string | null; is_draft: boolean; image_ids: string[] }>(
      `SELECT p.author_id,
              p.published_at IS NULL AS is_draft,
              ARRAY(SELECT i.id FROM post_images i WHERE i.post_id = p.id ORDER BY i.position) AS image_ids
         FROM posts p
        WHERE p.id = $1
          AND p.removed_at IS NULL`,
      [postId],
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_UPDATE] Reading post ${postId} (edit by user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const currentRow = current.rows[0];
  if (currentRow === undefined) {
    return { outcome: "post_not_found" };
  }
  // A draft exists only for its author: for anyone else it isn't there at all.
  if (currentRow.is_draft && currentRow.author_id !== userId) {
    return { outcome: "post_not_found" };
  }

  let roleCanEditAny = false;
  for (const allowedRole of ROLES_THAT_CAN_EDIT_ANY_POST) {
    if (allowedRole === role) {
      roleCanEditAny = true;
    }
  }
  if (currentRow.author_id !== userId && !roleCanEditAny) {
    return { outcome: "forbidden" };
  }

  // Early answer for an impossible image set (checked again inside the transaction).
  let keptCount = currentRow.image_ids.length;
  if (changes.keptImageIds !== undefined) {
    for (const keptId of changes.keptImageIds) {
      if (!currentRow.image_ids.includes(keptId)) {
        return { outcome: "unknown_image" };
      }
    }
    keptCount = changes.keptImageIds.length;
  }
  if (keptCount + newImages.length < POST_IMAGES_MIN_COUNT) {
    return { outcome: "too_few_images" };
  }
  if (keptCount + newImages.length > POST_IMAGES_MAX_COUNT) {
    return { outcome: "too_many_images" };
  }

  // --- 2. Upload the new images, in parallel --------------------------------------
  const uploadPromises: Promise<UploadApiResponse>[] = [];
  for (const image of newImages) {
    // Starting an upload can throw before any promise exists (bad options, SDK bug).
    try {
      const base64Image = image.buffer.toString("base64");
      uploadPromises.push(
        cloudinary.uploader.upload(`data:${image.contentType};base64,${base64Image}`, {
          agent: cloudinaryAgent,
          folder: `${CLOUDINARY_FOLDER}/${POST_IMAGES_SUBFOLDER}`,
          resource_type: "image",
          allowed_formats: ["jpg", "png", "webp"],
          transformation: [
            {
              width: POST_IMAGE_MAX_DIMENSION,
              height: POST_IMAGE_MAX_DIMENSION,
              crop: "limit",
              quality: "auto",
            },
          ],
        }),
      );
    } catch (err) {
      process.stderr.write(
        `[POSTS_UPDATE] Encoding or starting the upload of an image for post ${postId} (user ${userId}, ${image.buffer.length} bytes) failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
  }

  let uploadResults;
  try {
    uploadResults = await Promise.allSettled(uploadPromises);
  } catch (err) {
    process.stderr.write(
      `[POSTS_UPDATE] Waiting for the image uploads of post ${postId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const uploaded: UploadedPostImage[] = [];
  let anyUploadFailed = false;
  let anyImageUnreadable = false;
  for (const uploadResult of uploadResults) {
    if (uploadResult.status === "fulfilled") {
      uploaded.push({
        url: uploadResult.value.secure_url,
        publicId: uploadResult.value.public_id,
        width: uploadResult.value.width,
        height: uploadResult.value.height,
      });
    } else {
      anyUploadFailed = true;
      const reason: unknown = uploadResult.reason;
      process.stderr.write(
        `[POSTS_UPDATE] Cloudinary upload of an image for post ${postId} (user ${userId}) failed: ${inspect(reason, { depth: null })}\n`,
      );
      if (
        typeof reason === "object" &&
        reason !== null &&
        "http_code" in reason &&
        reason.http_code === 400
      ) {
        anyImageUnreadable = true;
      }
    }
  }

  if (anyUploadFailed) {
    const cleanupPromises = [];
    for (const image of uploaded) {
      cleanupPromises.push(
        cloudinary.uploader.destroy(image.publicId, CLOUDINARY_DESTROY_OPTIONS),
      );
    }
    let cleanupResults;
    try {
      cleanupResults = await Promise.allSettled(cleanupPromises);
    } catch (err) {
      process.stderr.write(
        `[POSTS_UPDATE] Waiting for the cleanup of partial uploads of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    for (let index = 0; index < cleanupResults.length; index++) {
      const cleanupResult = cleanupResults[index];
      const image = uploaded[index];
      if (cleanupResult !== undefined && cleanupResult.status === "rejected") {
        process.stderr.write(
          `[POSTS_UPDATE] Deleting the partial upload ${String(image?.publicId)} of post ${postId} failed, it is now an orphan in Cloudinary: ${inspect(cleanupResult.reason, { depth: null })}\n`,
        );
      }
    }

    if (anyImageUnreadable) {
      return { outcome: "invalid_image" };
    }
    return { outcome: "upload_failed" };
  }

  const newUrls: string[] = [];
  const newPublicIds: string[] = [];
  const newWidths: number[] = [];
  const newHeights: number[] = [];
  for (const image of uploaded) {
    newUrls.push(image.url);
    newPublicIds.push(image.publicId);
    newWidths.push(image.width);
    newHeights.push(image.height);
  }

  // --- 3. Apply everything in one transaction --------------------------------------
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[POSTS_UPDATE] Getting a database connection to edit post ${postId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    const cleanupPromises = [];
    for (const image of uploaded) {
      cleanupPromises.push(
        cloudinary.uploader.destroy(image.publicId, CLOUDINARY_DESTROY_OPTIONS),
      );
    }
    let cleanupResults;
    try {
      cleanupResults = await Promise.allSettled(cleanupPromises);
    } catch (cleanupErr) {
      process.stderr.write(
        `[POSTS_UPDATE] Waiting for the cleanup of the uploads of post ${postId} failed: ${inspect(cleanupErr, { depth: null })}\n`,
      );
      throw err;
    }
    for (let index = 0; index < cleanupResults.length; index++) {
      const cleanupResult = cleanupResults[index];
      const image = uploaded[index];
      if (cleanupResult !== undefined && cleanupResult.status === "rejected") {
        process.stderr.write(
          `[POSTS_UPDATE] Deleting the upload ${String(image?.publicId)} of post ${postId} failed, it is now an orphan in Cloudinary: ${inspect(cleanupResult.reason, { depth: null })}\n`,
        );
      }
    }
    throw err;
  }

  // Set when the transaction is rolled back on purpose (the post changed meanwhile).
  let abortOutcome:
    | "post_not_found"
    | "unknown_image"
    | "too_few_images"
    | "too_many_images"
    | "category_has_content"
    | null = null;
  let removedPublicIds: string[] = [];

  try {
    try {
      await client.query("BEGIN");

      // Locks the post: two edits of the same post run one after the other.
      const locked = await client.query<{ id: string; category: string; author_id: string | null; is_draft: boolean }>(
        "SELECT id, category, author_id, published_at IS NULL AS is_draft FROM posts WHERE id = $1 AND removed_at IS NULL FOR UPDATE",
        [postId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "post_not_found";
      } else if (lockedRow.is_draft && lockedRow.author_id !== userId) {
        abortOutcome = "post_not_found";
      } else {
        // Steps belong to guides and the journey to projects: a post that has them
        // can't move to another category until they are deleted.
        if (changes.category !== undefined && changes.category !== lockedRow.category) {
          const partsResult = await client.query<{ has_steps: boolean; has_journey: boolean }>(
            `SELECT EXISTS (SELECT 1 FROM guide_steps WHERE post_id = $1) AS has_steps,
                    EXISTS (SELECT 1 FROM project_journey_entries WHERE post_id = $1) AS has_journey`,
            [postId],
          );
          const partsRow = partsResult.rows[0];
          if (partsRow !== undefined && (partsRow.has_steps || partsRow.has_journey)) {
            abortOutcome = "category_has_content";
          }
        }

        const currentImages = await client.query<{ id: string }>(
          "SELECT id FROM post_images WHERE post_id = $1 ORDER BY position",
          [postId],
        );
        const currentImageIds: string[] = [];
        for (const imageRow of currentImages.rows) {
          currentImageIds.push(imageRow.id);
        }

        let keptImageIds = currentImageIds;
        if (changes.keptImageIds !== undefined) {
          keptImageIds = changes.keptImageIds;
          for (const keptId of keptImageIds) {
            if (abortOutcome === null && !currentImageIds.includes(keptId)) {
              abortOutcome = "unknown_image";
            }
          }
        }

        if (abortOutcome === null && keptImageIds.length + uploaded.length < POST_IMAGES_MIN_COUNT) {
          abortOutcome = "too_few_images";
        }
        if (abortOutcome === null && keptImageIds.length + uploaded.length > POST_IMAGES_MAX_COUNT) {
          abortOutcome = "too_many_images";
        }

        if (abortOutcome === null) {
          // Each field changes only when it was sent ($N flag true).
          await client.query(
            `UPDATE posts
                SET category      = CASE WHEN $2::boolean THEN $3 ELSE category END,
                    title         = CASE WHEN $4::boolean THEN $5 ELSE title END,
                    description   = CASE WHEN $6::boolean THEN $7 ELSE description END,
                    content       = CASE WHEN $8::boolean THEN $9 ELSE content END,
                    external_link = CASE WHEN $10::boolean THEN $11 ELSE external_link END,
                    github_link   = CASE WHEN $12::boolean THEN $13 ELSE github_link END,
                    -- Publishing happens once: a published post keeps its date.
                    published_at  = CASE WHEN $14::boolean AND published_at IS NULL THEN now() ELSE published_at END
              WHERE id = $1`,
            [
              postId,
              changes.category !== undefined,
              changes.category ?? null,
              changes.title !== undefined,
              changes.title ?? null,
              changes.description !== undefined,
              changes.description ?? null,
              changes.content !== undefined,
              changes.content ?? null,
              changes.externalLink !== undefined,
              changes.externalLink ?? null,
              changes.githubLink !== undefined,
              changes.githubLink ?? null,
              changes.publish,
            ],
          );

          // Images not kept are removed (their files are deleted after COMMIT).
          const removed = await client.query<{ public_id: string }>(
            `DELETE FROM post_images
              WHERE post_id = $1
                AND NOT (id = ANY ($2::uuid[]))
              RETURNING public_id`,
            [postId, keptImageIds],
          );
          const removedIds: string[] = [];
          for (const removedRow of removed.rows) {
            removedIds.push(removedRow.public_id);
          }

          // Pictures inside the content: those the new content no longer shows are
          // deleted (files after COMMIT); the editor's own new uploads join the post.
          if (changes.contentImageUrls !== undefined) {
            // A guide's steps and sections can show pictures too: a picture is only
            // deleted when no part of the post shows it any more.
            const droppedContentImages = await client.query<{ public_id: string }>(
              `DELETE FROM post_content_images i
                WHERE i.post_id = $1
                  AND NOT (i.url = ANY ($2::text[]))
                  AND NOT EXISTS (
                        SELECT 1 FROM guide_steps s
                         WHERE s.post_id = $1 AND strpos(replace(s.description, '&amp;', '&'), i.url) > 0)
                  AND NOT EXISTS (
                        SELECT 1 FROM guide_sections g
                          JOIN guide_steps s ON s.id = g.step_id
                         WHERE s.post_id = $1 AND strpos(replace(g.content, '&amp;', '&'), i.url) > 0)
                RETURNING i.public_id`,
              [postId, changes.contentImageUrls],
            );
            for (const droppedRow of droppedContentImages.rows) {
              removedIds.push(droppedRow.public_id);
            }
            await client.query(
              `UPDATE post_content_images
                  SET post_id = $1
                WHERE post_id IS NULL
                  AND uploader_id = $2
                  AND url = ANY ($3::text[])`,
              [postId, userId, changes.contentImageUrls],
            );
          }
          removedPublicIds = removedIds;

          // Kept images take positions 0.. in the order given; the unique
          // (post_id, position) constraint is checked at COMMIT, so swaps are fine.
          await client.query(
            `UPDATE post_images i
                SET position = k.ord - 1
               FROM unnest($2::uuid[]) WITH ORDINALITY AS k(id, ord)
              WHERE i.id = k.id
                AND i.post_id = $1`,
            [postId, keptImageIds],
          );

          // New images go after the kept ones.
          await client.query(
            `INSERT INTO post_images (post_id, url, public_id, width, height, position)
             SELECT $1, img.url, img.public_id, img.width, img.height, img.ord - 1 + $6
               FROM unnest($2::text[], $3::text[], $4::int[], $5::int[])
                    WITH ORDINALITY AS img(url, public_id, width, height, ord)`,
            [postId, newUrls, newPublicIds, newWidths, newHeights, keptImageIds.length],
          );

          if (changes.tags !== undefined) {
            await client.query("DELETE FROM post_tags WHERE post_id = $1", [postId]);
            await client.query(
              `INSERT INTO tags (name)
               SELECT unnest($1::text[])
               ON CONFLICT (name) DO NOTHING`,
              [changes.tags],
            );
            await client.query(
              `INSERT INTO post_tags (post_id, tag_id)
               SELECT $1, t.id FROM tags t WHERE t.name = ANY ($2::text[])`,
              [postId, changes.tags],
            );
          }
        }
      }

      if (abortOutcome === null) {
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[POSTS_UPDATE] Editing post ${postId} (user ${userId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[POSTS_UPDATE] ROLLBACK failed for post ${postId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }

      const cleanupPromises = [];
      for (const image of uploaded) {
        cleanupPromises.push(
          cloudinary.uploader.destroy(image.publicId, CLOUDINARY_DESTROY_OPTIONS),
        );
      }
      let cleanupResults;
      try {
        cleanupResults = await Promise.allSettled(cleanupPromises);
      } catch (cleanupErr) {
        process.stderr.write(
          `[POSTS_UPDATE] Waiting for the cleanup of the uploads of post ${postId} failed: ${inspect(cleanupErr, { depth: null })}\n`,
        );
        throw err;
      }
      for (let index = 0; index < cleanupResults.length; index++) {
        const cleanupResult = cleanupResults[index];
        const image = uploaded[index];
        if (cleanupResult !== undefined && cleanupResult.status === "rejected") {
          process.stderr.write(
            `[POSTS_UPDATE] Deleting the upload ${String(image?.publicId)} of post ${postId} failed, it is now an orphan in Cloudinary: ${inspect(cleanupResult.reason, { depth: null })}\n`,
          );
        }
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    // Nothing was saved: the new uploads would be orphans.
    const cleanupPromises = [];
    for (const image of uploaded) {
      cleanupPromises.push(
        cloudinary.uploader.destroy(image.publicId, CLOUDINARY_DESTROY_OPTIONS),
      );
    }
    let cleanupResults;
    try {
      cleanupResults = await Promise.allSettled(cleanupPromises);
    } catch (err) {
      process.stderr.write(
        `[POSTS_UPDATE] Waiting for the cleanup of the uploads of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    for (let index = 0; index < cleanupResults.length; index++) {
      const cleanupResult = cleanupResults[index];
      const image = uploaded[index];
      if (cleanupResult !== undefined && cleanupResult.status === "rejected") {
        process.stderr.write(
          `[POSTS_UPDATE] Deleting the upload ${String(image?.publicId)} of post ${postId} failed, it is now an orphan in Cloudinary: ${inspect(cleanupResult.reason, { depth: null })}\n`,
        );
      }
    }
    return { outcome: abortOutcome };
  }

  // --- 4. The edit is saved: delete the files of the removed images ---------------
  const destroyPromises = [];
  for (const publicId of removedPublicIds) {
    destroyPromises.push(
      cloudinary.uploader.destroy(publicId, CLOUDINARY_DESTROY_OPTIONS),
    );
  }
  let destroyResults;
  try {
    destroyResults = await Promise.allSettled(destroyPromises);
  } catch (err) {
    process.stderr.write(
      `[POSTS_UPDATE] Waiting for the removed images of post ${postId} to be deleted failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  for (let index = 0; index < destroyResults.length; index++) {
    const destroyResult = destroyResults[index];
    if (destroyResult !== undefined && destroyResult.status === "rejected") {
      // The edit is saved; a leftover file is not worth failing for.
      process.stderr.write(
        `[POSTS_UPDATE] Deleting the removed image ${String(removedPublicIds[index])} of post ${postId} failed, it is now an orphan in Cloudinary: ${inspect(destroyResult.reason, { depth: null })}\n`,
      );
    }
  }

  // --- 5. Read it back -------------------------------------------------------------
  let readBack;
  try {
    readBack = await getPost(postId, userId);
  } catch (err) {
    process.stderr.write(
      `[POSTS_UPDATE] Reading back post ${postId} after the edit by user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (readBack.outcome !== "found") {
    // Edited, but hidden right now (the author is banned): only moderators get here.
    return { outcome: "post_not_found" };
  }

  return { outcome: "updated", post: readBack.post };
};

// ===========================================================================
// DELETE /posts/:postId
// ===========================================================================
export const deletePost = async (
  userId: string,
  role: UserRole,
  postId: string,
): Promise<DeletePostResult> => {
  let client;
  try {
    client = await pool.connect();
  } catch (err) {
    process.stderr.write(
      `[POSTS_DELETE] Getting a database connection to delete post ${postId} (user ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  let abortOutcome: "post_not_found" | "forbidden" | null = null;
  const imagePublicIds: string[] = [];
  let deletedByModerator = false;

  try {
    try {
      await client.query("BEGIN");

      const locked = await client.query<{ author_id: string | null; is_draft: boolean }>(
        "SELECT author_id, published_at IS NULL AS is_draft FROM posts WHERE id = $1 AND removed_at IS NULL FOR UPDATE",
        [postId],
      );
      const lockedRow = locked.rows[0];

      if (lockedRow === undefined) {
        abortOutcome = "post_not_found";
      } else if (lockedRow.is_draft && lockedRow.author_id !== userId) {
        // A draft exists only for its author.
        abortOutcome = "post_not_found";
      } else {
        let roleCanDeleteAny = false;
        for (const allowedRole of ROLES_THAT_CAN_DELETE_ANY_POST) {
          if (allowedRole === role) {
            roleCanDeleteAny = true;
          }
        }
        if (lockedRow.author_id !== userId && !roleCanDeleteAny) {
          abortOutcome = "forbidden";
        }
        if (lockedRow.author_id !== userId) {
          deletedByModerator = true;
        }
      }

      if (abortOutcome === null) {
        // Every Cloudinary image of the post: its own, the pictures inside its content,
        // its guide sections' and its journey entries'. Deleted from Cloudinary after the
        // commit.
        const images = await client.query<{ public_id: string }>(
          `SELECT public_id FROM post_images WHERE post_id = $1
           UNION ALL
           SELECT public_id FROM post_content_images WHERE post_id = $1
           UNION ALL
           SELECT g.image_public_id
             FROM guide_sections g
             JOIN guide_steps s ON s.id = g.step_id
            WHERE s.post_id = $1 AND g.image_public_id IS NOT NULL
           UNION ALL
           SELECT image_public_id
             FROM project_journey_entries
            WHERE post_id = $1 AND image_public_id IS NOT NULL`,
          [postId],
        );
        for (const imageRow of images.rows) {
          imagePublicIds.push(imageRow.public_id);
        }

        // Someone other than the author deleted it: recorded in the moderation log, in
        // the same transaction, with the title (the post itself is about to go).
        if (deletedByModerator) {
          await client.query(
            `INSERT INTO moderation_actions
               (actor_id, actor_username, actor_role, action, target_type, target_id,
                subject_user_id, subject_username, details)
             SELECT a.id, a.username, $3, 'post.delete', 'post', p.id,
                    p.author_id, su.username,
                    jsonb_build_object('title', p.title, 'category', p.category)
               FROM posts p
               JOIN users a ON a.id = $2
               LEFT JOIN users su ON su.id = p.author_id
              WHERE p.id = $1`,
            [postId, userId, role],
          );
        }

        // Stats, images, tags links, likes, saves, shares, steps, sections and journey
        // entries go with it (ON DELETE CASCADE).
        await client.query("DELETE FROM posts WHERE id = $1", [postId]);
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
    } catch (err) {
      process.stderr.write(
        `[POSTS_DELETE] Deleting post ${postId} (user ${userId}) failed, rolling back: ${inspect(err, { depth: null })}\n`,
      );
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        process.stderr.write(
          `[POSTS_DELETE] ROLLBACK failed for post ${postId}: ${inspect(rollbackError, { depth: null })}\n`,
        );
      }
      throw err;
    }
  } finally {
    client.release();
  }

  if (abortOutcome !== null) {
    return { outcome: abortOutcome };
  }

  if (deletedByModerator) {
    process.stdout.write(
      `[POSTS_DELETE] Post ${postId} was deleted by moderator ${userId} (role ${role}), not by its author.\n`,
    );
  }

  // The post is gone: delete its image files.
  const destroyPromises = [];
  for (const publicId of imagePublicIds) {
    destroyPromises.push(
      cloudinary.uploader.destroy(publicId, CLOUDINARY_DESTROY_OPTIONS),
    );
  }
  let destroyResults;
  try {
    destroyResults = await Promise.allSettled(destroyPromises);
  } catch (err) {
    process.stderr.write(
      `[POSTS_DELETE] Waiting for the images of deleted post ${postId} to be deleted failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  for (let index = 0; index < destroyResults.length; index++) {
    const destroyResult = destroyResults[index];
    if (destroyResult !== undefined && destroyResult.status === "rejected") {
      process.stderr.write(
        `[POSTS_DELETE] Deleting image ${String(imagePublicIds[index])} of deleted post ${postId} failed, it is now an orphan in Cloudinary: ${inspect(destroyResult.reason, { depth: null })}\n`,
      );
    }
  }

  return { outcome: "deleted" };
};

// ===========================================================================
// PUT /posts/:postId/like
// ===========================================================================
export const likePost = async (userId: string, postId: string): Promise<LikeResult> => {
  let visible;
  try {
    visible = await pool.query<{ id: string; author_id: string | null }>(
      `SELECT p.id, p.author_id
         FROM posts p
         LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
        WHERE p.id = $1
          AND p.published_at IS NOT NULL
          AND p.removed_at IS NULL
          AND (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))`,
      [postId],
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_LIKE] Reading post ${postId} (to be liked by ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (visible.rows[0] === undefined) {
    return { outcome: "post_not_found" };
  }

  // Liking twice is not an error: the second time changes nothing. The trigger on
  // post_likes moves likes_count.
  let inserted;
  try {
    inserted = await pool.query(
      `INSERT INTO post_likes (user_id, post_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, post_id) DO NOTHING`,
      [userId, postId],
    );
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    if (code === PG_FOREIGN_KEY_VIOLATION) {
      process.stderr.write(
        `[POSTS_LIKE] Post ${postId} or user ${userId} disappeared while liking: ${inspect(err, { depth: null })}\n`,
      );
      return { outcome: "post_not_found" };
    }
    process.stderr.write(
      `[POSTS_LIKE] User ${userId} liking post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // The bell: only a new like notifies the author (never your own post).
  const likeAuthorId = visible.rows[0].author_id;
  if ((inserted.rowCount ?? 0) > 0 && likeAuthorId !== null) {
    try {
      await notifyActivity({
        recipientId: likeAuthorId,
        actorId: userId,
        type: "POST_LIKE",
        postId: postId,
        commentId: null,
        groupCommentId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[POSTS_LIKE] Notifying the author of post ${postId} failed (the like stays): ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  let countResult;
  try {
    countResult = await pool.query<{ likes_count: string }>(
      "SELECT likes_count FROM post_stats WHERE post_id = $1",
      [postId],
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_LIKE] Reading the like count of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = countResult.rows[0];
  if (row === undefined) {
    return { outcome: "post_not_found" };
  }
  return { outcome: "done", liked: true, likesCount: Number(row.likes_count) };
};

// ===========================================================================
// DELETE /posts/:postId/like
// ===========================================================================
export const unlikePost = async (userId: string, postId: string): Promise<LikeResult> => {
  // Unliking works for any existing post, even a hidden one, so people can clean up.
  // Unliking a post you don't like is not an error. The trigger moves likes_count.
  let removed;
  try {
    removed = await pool.query<{ author_id: string | null }>(
      `DELETE FROM post_likes WHERE user_id = $1 AND post_id = $2
       RETURNING (SELECT p.author_id FROM posts p WHERE p.id = $2) AS author_id`,
      [userId, postId],
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_UNLIKE] User ${userId} unliking post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // The bell: they leave the author's unread notification for this post.
  const unlikeAuthorId = removed.rows[0]?.author_id ?? null;
  if (unlikeAuthorId !== null) {
    try {
      await withdrawActivity({
        recipientId: unlikeAuthorId,
        actorId: userId,
        type: "POST_LIKE",
        postId: postId,
        commentId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[POSTS_UNLIKE] Withdrawing the like notification for post ${postId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  let countResult;
  try {
    countResult = await pool.query<{ likes_count: string }>(
      "SELECT likes_count FROM post_stats WHERE post_id = $1",
      [postId],
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_UNLIKE] Reading the like count of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = countResult.rows[0];
  if (row === undefined) {
    return { outcome: "post_not_found" };
  }
  return { outcome: "done", liked: false, likesCount: Number(row.likes_count) };
};

// ===========================================================================
// PUT /posts/:postId/save
// ===========================================================================
export const savePost = async (userId: string, postId: string): Promise<SaveResult> => {
  let visible;
  try {
    visible = await pool.query<{ id: string; author_id: string | null }>(
      `SELECT p.id, p.author_id
         FROM posts p
         LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
        WHERE p.id = $1
          AND p.published_at IS NOT NULL
          AND p.removed_at IS NULL
          AND (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))`,
      [postId],
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_SAVE] Reading post ${postId} (to be saved by ${userId}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (visible.rows[0] === undefined) {
    return { outcome: "post_not_found" };
  }

  // Saving twice is not an error. The trigger on post_saves moves saves_count.
  let inserted;
  try {
    inserted = await pool.query(
      `INSERT INTO post_saves (user_id, post_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, post_id) DO NOTHING`,
      [userId, postId],
    );
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    if (code === PG_FOREIGN_KEY_VIOLATION) {
      process.stderr.write(
        `[POSTS_SAVE] Post ${postId} or user ${userId} disappeared while saving: ${inspect(err, { depth: null })}\n`,
      );
      return { outcome: "post_not_found" };
    }
    process.stderr.write(
      `[POSTS_SAVE] User ${userId} saving post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // The bell: only a new save notifies the author (never your own post).
  const saveAuthorId = visible.rows[0].author_id;
  if ((inserted.rowCount ?? 0) > 0 && saveAuthorId !== null) {
    try {
      await notifyActivity({
        recipientId: saveAuthorId,
        actorId: userId,
        type: "POST_SAVE",
        postId: postId,
        commentId: null,
        groupCommentId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[POSTS_SAVE] Notifying the author of post ${postId} failed (the save stays): ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  let countResult;
  try {
    countResult = await pool.query<{ saves_count: string }>(
      "SELECT saves_count FROM post_stats WHERE post_id = $1",
      [postId],
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_SAVE] Reading the save count of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = countResult.rows[0];
  if (row === undefined) {
    return { outcome: "post_not_found" };
  }
  return { outcome: "done", saved: true, savesCount: Number(row.saves_count) };
};

// ===========================================================================
// DELETE /posts/:postId/save
// ===========================================================================
export const unsavePost = async (userId: string, postId: string): Promise<SaveResult> => {
  // The trigger on post_saves moves saves_count.
  let removed;
  try {
    removed = await pool.query<{ author_id: string | null }>(
      `DELETE FROM post_saves WHERE user_id = $1 AND post_id = $2
       RETURNING (SELECT p.author_id FROM posts p WHERE p.id = $2) AS author_id`,
      [userId, postId],
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_UNSAVE] User ${userId} unsaving post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  // The bell: they leave the author's unread notification for this post.
  const unsaveAuthorId = removed.rows[0]?.author_id ?? null;
  if (unsaveAuthorId !== null) {
    try {
      await withdrawActivity({
        recipientId: unsaveAuthorId,
        actorId: userId,
        type: "POST_SAVE",
        postId: postId,
        commentId: null,
      });
    } catch (err) {
      process.stderr.write(
        `[POSTS_UNSAVE] Withdrawing the save notification for post ${postId} failed: ${inspect(err, { depth: null })}\n`,
      );
    }
  }

  let countResult;
  try {
    countResult = await pool.query<{ saves_count: string }>(
      "SELECT saves_count FROM post_stats WHERE post_id = $1",
      [postId],
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_UNSAVE] Reading the save count of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = countResult.rows[0];
  if (row === undefined) {
    return { outcome: "post_not_found" };
  }
  return { outcome: "done", saved: false, savesCount: Number(row.saves_count) };
};

// ===========================================================================
// POST /posts/:postId/shares
// ===========================================================================
// countIt = false when the controller saw the same sharer share this post on this
// platform a moment ago: the current count is answered without adding a share.
export const sharePost = async (
  postId: string,
  userId: string | null,
  platform: SharePlatform,
  countIt: boolean,
): Promise<ShareResult> => {
  if (!countIt) {
    let current;
    try {
      current = await pool.query<{ shares_count: string }>(
        `SELECT s.shares_count
           FROM post_stats s
           JOIN posts p ON p.id = s.post_id
           LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
          WHERE s.post_id = $1
            AND p.published_at IS NOT NULL
            AND p.removed_at IS NULL
          AND (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))`,
        [postId],
      );
    } catch (err) {
      process.stderr.write(
        `[POSTS_SHARE] Reading the share count of post ${postId} failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    const currentRow = current.rows[0];
    if (currentRow === undefined) {
      return { outcome: "post_not_found" };
    }
    return { outcome: "done", sharesCount: Number(currentRow.shares_count) };
  }

  // The share row is only written for a visible post; the counter moves with it.
  let result;
  try {
    result = await pool.query<{ shares_count: string }>(
      `WITH inserted AS (
         INSERT INTO post_shares (post_id, user_id, platform)
         SELECT p.id, $2::uuid, $3
           FROM posts p
           LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
          WHERE p.id = $1
            AND p.published_at IS NOT NULL
            AND p.removed_at IS NULL
          AND (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
         RETURNING post_id
       )
       UPDATE post_stats
          SET shares_count = shares_count + 1
        WHERE post_id = (SELECT post_id FROM inserted)
        RETURNING shares_count`,
      [postId, userId, platform],
    );
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    if (code === PG_FOREIGN_KEY_VIOLATION) {
      process.stderr.write(
        `[POSTS_SHARE] Post ${postId} or user ${String(userId)} disappeared while sharing: ${inspect(err, { depth: null })}\n`,
      );
      return { outcome: "post_not_found" };
    }
    process.stderr.write(
      `[POSTS_SHARE] Recording a ${platform} share of post ${postId} (user ${String(userId)}) failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined) {
    return { outcome: "post_not_found" };
  }
  return { outcome: "done", sharesCount: Number(row.shares_count) };
};

// ===========================================================================
// POST /posts/:postId/views
// ===========================================================================
// The controller already dropped repeat views (Redis); this only counts. viewerId is
// null when logged out. The author's own views are not counted (one statement: find
// the post, then count the view only when the viewer is someone else).
export const recordPostView = async (postId: string, viewerId: string | null): Promise<ViewResult> => {
  let result;
  try {
    result = await pool.query<{ found: boolean; counted: boolean }>(
      `WITH target AS (
         SELECT p.id, p.author_id
           FROM posts p
           LEFT JOIN users u ON u.id = p.author_id AND u.delete_after IS NULL
          WHERE p.id = $1
            AND p.published_at IS NOT NULL
            AND p.removed_at IS NULL
          AND (u.id IS NULL OR u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))
       ),
       counted AS (
         UPDATE post_stats s
            SET views_count = s.views_count + 1
           FROM target t
          WHERE s.post_id = t.id
            AND t.author_id IS DISTINCT FROM $2::uuid
          RETURNING s.post_id
       )
       SELECT EXISTS (SELECT 1 FROM target) AS found,
              EXISTS (SELECT 1 FROM counted) AS counted`,
      [postId, viewerId],
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_VIEW] Counting a view of post ${postId} by ${String(viewerId)} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  const row = result.rows[0];
  if (row === undefined || !row.found) {
    return { outcome: "post_not_found" };
  }
  if (!row.counted) {
    return { outcome: "own_post" };
  }
  return { outcome: "done" };
};

// ===========================================================================
// POST /posts/:postId/publish
// ===========================================================================
// Makes a draft public. Only its author can, and only once: a published post never
// goes back to being a draft.
export const publishPost = async (
  userId: string,
  postId: string,
): Promise<PublishPostResult> => {
  let result;
  try {
    result = await pool.query<{ id: string }>(
      `UPDATE posts
          SET published_at = now()
        WHERE id = $1
          AND author_id = $2
          AND published_at IS NULL
          AND removed_at IS NULL
        RETURNING id`,
      [postId, userId],
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_PUBLISH] Publishing post ${postId} by user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }

  if (result.rows[0] === undefined) {
    // Nothing changed: tell apart "not yours / not there" from "already public".
    let current;
    try {
      current = await pool.query<{ author_id: string | null; is_draft: boolean }>(
        "SELECT author_id, published_at IS NULL AS is_draft FROM posts WHERE id = $1 AND removed_at IS NULL",
        [postId],
      );
    } catch (err) {
      process.stderr.write(
        `[POSTS_PUBLISH] Reading post ${postId} after a publish by user ${userId} changed nothing failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    const currentRow = current.rows[0];
    if (currentRow === undefined) {
      return { outcome: "post_not_found" };
    }
    if (currentRow.is_draft) {
      // Someone else's draft: for them it doesn't exist.
      return { outcome: "post_not_found" };
    }
    if (currentRow.author_id !== userId) {
      return { outcome: "forbidden" };
    }
    return { outcome: "already_published" };
  }

  let readBack;
  try {
    readBack = await getPost(postId, userId);
  } catch (err) {
    process.stderr.write(
      `[POSTS_PUBLISH] Reading back post ${postId} after it was published by user ${userId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (readBack.outcome !== "found") {
    // Published, but hidden right now (the author is banned).
    return { outcome: "post_not_found" };
  }

  return { outcome: "published", post: readBack.post };
};

// ===========================================================================
// POST /posts/content-images
// ===========================================================================
// One picture pasted or dropped into the editor. It is uploaded right away and tracked
// in post_content_images with no post yet; saving a post whose content shows it makes
// it the post's. Uploads nobody saved are deleted after a day: each new upload of the
// same person first clears their own old leftovers.
export const uploadContentImage = async (
  uploaderId: string,
  image: IncomingPostImage,
): Promise<UploadContentImageResult> => {
  // --- 1. Clear this person's old unclaimed uploads ---------------------------------
  let leftovers;
  try {
    leftovers = await pool.query<{ public_id: string }>(
      `DELETE FROM post_content_images
        WHERE uploader_id = $1
          AND post_id IS NULL
          AND created_at < now() - make_interval(hours => $2)
        RETURNING public_id`,
      [uploaderId, UNCLAIMED_CONTENT_IMAGE_MAX_AGE_HOURS],
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_CONTENT_IMAGE] Clearing the old unused content pictures of user ${uploaderId} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
  if (leftovers.rows.length > 0) {
    const leftoverPromises = [];
    for (const leftoverRow of leftovers.rows) {
      leftoverPromises.push(
        cloudinary.uploader.destroy(leftoverRow.public_id, CLOUDINARY_DESTROY_OPTIONS),
      );
    }
    let leftoverResults;
    try {
      leftoverResults = await Promise.allSettled(leftoverPromises);
    } catch (err) {
      process.stderr.write(
        `[POSTS_CONTENT_IMAGE] Waiting for the old unused content pictures of user ${uploaderId} to be deleted failed: ${inspect(err, { depth: null })}\n`,
      );
      throw err;
    }
    for (let index = 0; index < leftoverResults.length; index++) {
      const leftoverResult = leftoverResults[index];
      if (leftoverResult !== undefined && leftoverResult.status === "rejected") {
        // The new upload still goes ahead; a leftover file is not worth failing for.
        process.stderr.write(
          `[POSTS_CONTENT_IMAGE] Deleting the unused content picture ${String(leftovers.rows[index]?.public_id)} of user ${uploaderId} failed, it is now an orphan in Cloudinary: ${inspect(leftoverResult.reason, { depth: null })}\n`,
        );
      }
    }
  }

  // --- 2. Upload ------------------------------------------------------------------------
  let uploadResponse: UploadApiResponse;
  try {
    const base64Image = image.buffer.toString("base64");
    uploadResponse = await cloudinary.uploader.upload(`data:${image.contentType};base64,${base64Image}`, {
      agent: cloudinaryAgent,
      folder: `${CLOUDINARY_FOLDER}/${CONTENT_IMAGES_SUBFOLDER}`,
      resource_type: "image",
      allowed_formats: ["jpg", "png", "webp"],
      transformation: [
        {
          width: POST_IMAGE_MAX_DIMENSION,
          height: POST_IMAGE_MAX_DIMENSION,
          crop: "limit",
          quality: "auto",
        },
      ],
    });
  } catch (err) {
    process.stderr.write(
      `[POSTS_CONTENT_IMAGE] Cloudinary upload of a content picture of user ${uploaderId} (${image.buffer.length} bytes) failed: ${inspect(err, { depth: null })}\n`,
    );
    // Cloudinary answers 400 when the file is not a readable image.
    if (
      typeof err === "object" &&
      err !== null &&
      "http_code" in err &&
      err.http_code === 400
    ) {
      return { outcome: "invalid_image" };
    }
    return { outcome: "upload_failed" };
  }

  // --- 3. Track it -------------------------------------------------------------------
  try {
    await pool.query(
      `INSERT INTO post_content_images (uploader_id, url, public_id, width, height)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        uploaderId,
        uploadResponse.secure_url,
        uploadResponse.public_id,
        uploadResponse.width,
        uploadResponse.height,
      ],
    );
  } catch (err) {
    process.stderr.write(
      `[POSTS_CONTENT_IMAGE] Saving the content picture ${uploadResponse.public_id} of user ${uploaderId} failed: ${inspect(err, { depth: null })}\n`,
    );
    // Not tracked = never cleaned up: remove the file now.
    try {
      await cloudinary.uploader.destroy(uploadResponse.public_id, CLOUDINARY_DESTROY_OPTIONS);
    } catch (destroyErr) {
      process.stderr.write(
        `[POSTS_CONTENT_IMAGE] Deleting the untracked upload ${uploadResponse.public_id} of user ${uploaderId} failed, it is now an orphan in Cloudinary: ${inspect(destroyErr, { depth: null })}\n`,
      );
    }
    const code = (err as { code?: unknown }).code;
    if (code === PG_FOREIGN_KEY_VIOLATION) {
      // The account was deleted a moment ago.
      return { outcome: "author_not_found" };
    }
    throw err;
  }

  return {
    outcome: "uploaded",
    image: {
      url: uploadResponse.secure_url,
      width: uploadResponse.width,
      height: uploadResponse.height,
    },
  };
};
