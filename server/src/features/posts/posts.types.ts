// src/features/posts/posts.types.ts
//
// Shared data of the posts feature: categories, limits, and the shapes the API sends.

// Postgres error code: a row points at a row that doesn't exist (here: the post or the
// user was deleted between our check and the insert).
export const PG_FOREIGN_KEY_VIOLATION = "23503";

export const POST_CATEGORIES = [
  "PROJECT",
  "GUIDE",
  "BLOG",
  "ARTICLE",
  "RESOURCE",
  "SHOWCASE",
  "DISCUSSION",
] as const;
export type PostCategory = (typeof POST_CATEGORIES)[number];

export const SHARE_PLATFORMS = [
  "TWITTER",
  "FACEBOOK",
  "LINKEDIN",
  "EMAIL",
  "WHATSAPP",
  "REDDIT",
  "LINK_COPIED",
  "INTERNAL_MESSAGE",
  "OTHER",
] as const;
export type SharePlatform = (typeof SHARE_PLATFORMS)[number];

// relevance = "Best match": only with a search. most-liked / most-discussed = all time.
export const POST_SORTS = [
  "relevance",
  "newest",
  "oldest",
  "most-liked",
  "most-discussed",
  "title-asc",
  "title-desc",
] as const;
export type PostSort = (typeof POST_SORTS)[number];

// any = posts with at least one of the chosen tags; all = posts with every one of them.
export const TAG_MODES = ["any", "all"] as const;
export type TagMode = (typeof TAG_MODES)[number];

// all    = every published post (public)
// liked  = posts the logged-in user liked (private to them)
// saved  = posts the logged-in user saved (private to them)
// drafts = the logged-in user's own drafts (private to them), newest started first
export const POST_SCOPES = ["all", "liked", "saved", "drafts"] as const;
export type PostScope = (typeof POST_SCOPES)[number];

// draft     = only the author can see it (published_at is NULL)
// published = public. A published post never goes back to being a draft.
export const POST_STATUSES = ["draft", "published"] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

// --- Text limits (the same numbers are CHECK constraints in the posts migration) ---
export const TITLE_MIN_LENGTH = 5;
export const TITLE_MAX_LENGTH = 150;
export const DESCRIPTION_MIN_LENGTH = 10;
export const DESCRIPTION_MAX_LENGTH = 300;
// Content is counted as the TEXT a reader sees (tags stripped)...
export const CONTENT_TEXT_MIN_LENGTH = 20;
export const CONTENT_TEXT_MAX_LENGTH = 50000;
// ...and the stored HTML has its own hard cap.
export const CONTENT_HTML_MAX_LENGTH = 200000;
export const LINK_MAX_LENGTH = 2048;

export const TAGS_MIN_COUNT = 1;
export const TAGS_MAX_COUNT = 10;
export const TAG_MAX_LENGTH = 25;

// --- Images ---
// Multipart field name of the image files on create and edit.
export const POST_IMAGES_FIELD = "images";
export const POST_IMAGES_MIN_COUNT = 1;
export const POST_IMAGES_MAX_COUNT = 5;
export const POST_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
// The text fields of a post together stay far below this; it stops a giant field from
// being buffered in memory.
export const POST_FIELD_MAX_BYTES = 512 * 1024;
export const POST_FIELDS_MAX_COUNT = 20;
// Cloudinary shrinks anything wider or taller than this ON UPLOAD (never enlarges), and
// the re-encode drops EXIF data such as GPS location from phone photos.
export const POST_IMAGE_MAX_DIMENSION = 2000;
// Inside CLOUDINARY_FOLDER: far-farm-land/posts/<random public id>
export const POST_IMAGES_SUBFOLDER = "posts";

export const ALLOWED_POST_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type AllowedPostImageType = (typeof ALLOWED_POST_IMAGE_TYPES)[number];

// --- Pictures inside the content (pasted or dropped into the editor) ---
// Multipart field name of the one image file of POST /posts/content-images.
export const CONTENT_IMAGE_FIELD = "image";
export const CONTENT_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const CONTENT_IMAGE_FIELDS_MAX_COUNT = 2;
// Inside CLOUDINARY_FOLDER: far-farm-land/posts/content/<random public id>
export const CONTENT_IMAGES_SUBFOLDER = "posts/content";
// An upload no saved post uses after this long is deleted (the writer never saved).
export const UNCLAIMED_CONTENT_IMAGE_MAX_AGE_HOURS = 24;
// At most this many pictures inside one post's content.
export const CONTENT_IMAGES_MAX_PER_POST = 30;
// Guide parts can show pictures inside their text too (uploaded the same way). They
// belong to the guide's post: they are deleted once no part of the guide shows them.
export const STEP_DESCRIPTION_IMAGES_MAX = 10;
export const SECTION_CONTENT_IMAGES_MAX = 30;

// --- Lists ---
export const POST_LIST_DEFAULT_PAGE_SIZE = 12;
export const POST_LIST_MAX_PAGE_SIZE = 50;
export const TAG_LIST_MAX_SIZE = 100;
// GET /posts/tags with scope=all is the same for everyone and counts over every post,
// so its answer is kept in Redis this long (new tags show up within a minute).
export const TAG_LIST_CACHE_SECONDS = 60;

// --- Top of the week (home page, GET /posts/top-week) ---
// Points a post earns for what OTHER members did with it in the last TOP_WEEK_DAYS days
// (a rolling window, not a calendar week). The author's own likes, saves and comments
// don't count. Only published, visible posts take part. No filler: a quiet week shows
// fewer posts, an empty week none.
export const TOP_WEEK_DAYS = 7;
export const TOP_WEEK_LIMIT = 5;
export const TOP_WEEK_POINTS_PER_LIKE = 1;
// Keeping a post to come back to says more than a tap.
export const TOP_WEEK_POINTS_PER_SAVE = 2;
// Writing takes real effort.
export const TOP_WEEK_POINTS_PER_COMMENT = 3;
// The same for everyone: kept in Redis this long.
export const TOP_WEEK_CACHE_SECONDS = 300;
export const SEARCH_QUERY_MAX_LENGTH = 200;
// "Best match" ranks at most this many of the newest matching posts (the shortlist), and
// list totals stop counting here ("1,000+"). Nobody scrolls past it, and it keeps a
// search over a very common word as fast as one over a rare word.
export const POST_LIST_RESULT_CAP = 1000;

// --- Views and shares ---
// The same viewer (account, or IP when logged out) counts as one view per post per
// this many seconds. A logged-in author's views of their own post never count.
export const VIEW_DEDUPE_SECONDS = 6 * 60 * 60;
// The same sharer counts once per post and platform per this many seconds.
export const SHARE_DEDUPE_SECONDS = 60 * 60;

// --- Who may change posts (real role names, see auth.types.ts USER_ROLES) ---
// Edit: the author, or a super admin.
export const ROLES_THAT_CAN_EDIT_ANY_POST = ["developer_super_admin"] as const;
// Delete: the author, or a moderator.
export const ROLES_THAT_CAN_DELETE_ANY_POST = ["developer_admin", "developer_super_admin"] as const;

// ===========================================================================
// Shapes sent to the client
// ===========================================================================

export type PostAuthor = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
};

export type PostImage = {
  id: string;
  url: string;
  width: number;
  height: number;
  // 0 = cover image.
  position: number;
};

export type PostCounts = {
  likes: number;
  saves: number;
  shares: number;
  views: number;
  comments: number;
};

// What the logged-in viewer did with this post. null when logged out.
export type PostViewerState = {
  liked: boolean;
  saved: boolean;
};

// A post in a list (feed, search, liked, saved): everything but the content, which can
// be large.
export type PostSummary = {
  id: string;
  category: PostCategory;
  title: string;
  description: string;
  externalLink: string | null;
  githubLink: string | null;
  // null = the author deleted their account; show "Deleted user".
  author: PostAuthor | null;
  tags: string[];
  images: PostImage[];
  counts: PostCounts;
  viewer: PostViewerState | null;
  // draft: only the author gets the post at all.
  status: PostStatus;
  // null while it is a draft. Show this date (not createdAt) as "published on".
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

// One post with its content (detail page).
export type PostDetail = PostSummary & {
  content: string;
};

export type PostListTotal = {
  // How many posts match, counted up to POST_LIST_RESULT_CAP.
  count: number;
  // true = there are more than count ("1,000+").
  isCapped: boolean;
};

export type PostListPage = {
  posts: PostSummary[];
  // Pass back as ?cursor= to get the next page. null when there is no next page.
  nextCursor: string | null;
  // Only on the first page (no cursor); null on the pages after it.
  total: PostListTotal | null;
};

// What the cursor holds: the sort it belongs to and the position of the last row of
// the page. sortDate is the exact Postgres timestamp as text (microseconds), so no row
// is skipped or repeated: the publish date, or for the drafts list the creation date.
// score is the value of the last row for relevance, most-liked and most-discussed
// (null for the other sorts). rankedAt is the moment the "Best match" list was first
// ranked: later pages rank with the same moment, so the recency part of the score does
// not drift while someone scrolls.
export type PostListCursor = {
  sort: PostSort;
  sortDate: string;
  title: string;
  id: string;
  score: number | null;
  rankedAt: string | null;
};

export type TagCount = {
  name: string;
  postsCount: number;
};

// ===========================================================================
// Service inputs
// ===========================================================================

export type PostListFilters = {
  scope: PostScope;
  category: PostCategory | null;
  authorId: string | null;
  search: string | null;
  tags: string[];
  tagMode: TagMode;
  sort: PostSort;
};

// An image already uploaded to Cloudinary, about to be saved with the post.
export type UploadedPostImage = {
  url: string;
  publicId: string;
  width: number;
  height: number;
};

// A validated image file from the request.
export type IncomingPostImage = {
  buffer: Buffer;
  contentType: AllowedPostImageType;
};

export type NewPostInput = {
  category: PostCategory;
  title: string;
  description: string;
  // Already sanitized.
  content: string;
  externalLink: string | null;
  githubLink: string | null;
  tags: string[];
  // draft = save it privately; published = public right away.
  status: PostStatus;
  // The https links of the pictures inside the content (from the sanitized HTML). Those
  // the author uploaded through POST /posts/content-images become owned by the post.
  contentImageUrls: string[];
};

// undefined = leave as it is.
export type PostChangesInput = {
  category: PostCategory | undefined;
  title: string | undefined;
  description: string | undefined;
  // Already sanitized.
  content: string | undefined;
  // null = remove the link.
  externalLink: string | null | undefined;
  githubLink: string | null | undefined;
  tags: string[] | undefined;
  // The existing images to keep, in their new order. undefined = keep all, same order.
  keptImageIds: string[] | undefined;
  // true = publish a draft together with this edit (nothing happens to a published post).
  publish: boolean;
  // Pictures inside the new content (undefined when the content isn't changed). Owned
  // pictures no longer in it are deleted; the editor's own new uploads become owned.
  contentImageUrls: string[] | undefined;
};

// A picture uploaded for the content, before any post uses it.
export type ContentImage = {
  url: string;
  width: number;
  height: number;
};

// ===========================================================================
// Service results
// ===========================================================================

export type CreatePostResult =
  | { outcome: "created"; post: PostDetail }
  | { outcome: "invalid_image" }
  | { outcome: "upload_failed" }
  | { outcome: "author_not_found" };

export type UpdatePostResult =
  | { outcome: "updated"; post: PostDetail }
  | { outcome: "post_not_found" }
  | { outcome: "forbidden" }
  | { outcome: "unknown_image" }
  | { outcome: "too_few_images" }
  | { outcome: "too_many_images" }
  | { outcome: "category_has_content" }
  | { outcome: "invalid_image" }
  | { outcome: "upload_failed" };

export type PublishPostResult =
  | { outcome: "published"; post: PostDetail }
  | { outcome: "already_published" }
  | { outcome: "post_not_found" }
  | { outcome: "forbidden" };

export type UploadContentImageResult =
  | { outcome: "uploaded"; image: ContentImage }
  | { outcome: "invalid_image" }
  | { outcome: "upload_failed" }
  | { outcome: "author_not_found" };

export type DeletePostResult =
  | { outcome: "deleted" }
  | { outcome: "post_not_found" }
  | { outcome: "forbidden" };

export type GetPostResult =
  | { outcome: "found"; post: PostDetail }
  | { outcome: "post_not_found" };

export type LikeResult =
  | { outcome: "done"; liked: boolean; likesCount: number }
  | { outcome: "post_not_found" };

export type SaveResult =
  | { outcome: "done"; saved: boolean; savesCount: number }
  | { outcome: "post_not_found" };

export type ShareResult =
  | { outcome: "done"; sharesCount: number }
  | { outcome: "post_not_found" };

// own_post = the viewer wrote it: authors don't add views to their own posts.
export type ViewResult =
  | { outcome: "done" }
  | { outcome: "own_post" }
  | { outcome: "post_not_found" };

// ===========================================================================
// Guide steps and sections (GUIDE posts only)
// ===========================================================================

export const STEP_TITLE_MIN_LENGTH = 3;
export const STEP_TITLE_MAX_LENGTH = 150;
// Counted as the TEXT a reader sees; the stored HTML has its own cap.
export const STEP_DESCRIPTION_TEXT_MIN_LENGTH = 10;
export const STEP_DESCRIPTION_TEXT_MAX_LENGTH = 1000;
export const STEP_DESCRIPTION_HTML_MAX_LENGTH = 10000;

export const SECTION_TITLE_MIN_LENGTH = 3;
export const SECTION_TITLE_MAX_LENGTH = 150;
export const SECTION_CONTENT_TEXT_MIN_LENGTH = 10;
export const SECTION_CONTENT_TEXT_MAX_LENGTH = 20000;
export const SECTION_CONTENT_HTML_MAX_LENGTH = 100000;

export const MAX_STEPS_PER_GUIDE = 50;
export const MAX_SECTIONS_PER_STEP = 30;

// The frontend embeds YouTube only, so only YouTube video links are accepted:
// youtube.com/watch?v=ID, youtube.com/shorts/ID, youtube.com/embed/ID, youtu.be/ID.
export const YOUTUBE_VIDEO_URL_PATTERN =
  /^https:\/\/((www\.|m\.)?youtube\.com\/(watch\?([^#\s]*&)?v=[A-Za-z0-9_-]{11}|shorts\/[A-Za-z0-9_-]{11}|embed\/[A-Za-z0-9_-]{11})|youtu\.be\/[A-Za-z0-9_-]{11})([?&#][^\s]*)?$/;

// ===========================================================================
// Project journey (PROJECT posts only)
// ===========================================================================

export const JOURNEY_CATEGORIES = [
  "FEATURE",
  "BUG_FIX",
  "REFACTOR",
  "DEPLOYMENT",
  "DOCUMENTATION",
  "CHORE",
  "OTHER",
] as const;
export type JourneyCategory = (typeof JOURNEY_CATEGORIES)[number];

export const JOURNEY_VERSION_MAX_LENGTH = 50;
export const JOURNEY_TITLE_MIN_LENGTH = 3;
export const JOURNEY_TITLE_MAX_LENGTH = 255;
export const JOURNEY_DESCRIPTION_MIN_LENGTH = 10;
export const JOURNEY_DESCRIPTION_MAX_LENGTH = 2000;
export const MAX_JOURNEY_ENTRIES_PER_PROJECT = 200;

// --- Single images of sections and journey entries ---
// Multipart field name of the one image file.
export const PART_IMAGE_FIELD = "image";
export const PART_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const PART_FIELDS_MAX_COUNT = 15;
// Inside CLOUDINARY_FOLDER: far-farm-land/posts/sections/... and .../posts/journey/...
export const SECTION_IMAGES_SUBFOLDER = "posts/sections";
export const JOURNEY_IMAGES_SUBFOLDER = "posts/journey";

// ===========================================================================
// Shapes sent to the client
// ===========================================================================

export type PartImage = {
  url: string;
  width: number;
  height: number;
};

export type GuideSection = {
  id: string;
  title: string | null;
  content: string;
  videoUrl: string | null;
  image: PartImage | null;
  position: number;
  createdAt: string;
  updatedAt: string;
};

export type GuideStep = {
  id: string;
  title: string;
  description: string;
  position: number;
  sections: GuideSection[];
  createdAt: string;
  updatedAt: string;
};

// The guide's table of contents: what the sidebar needs, without any descriptions or
// section contents (those come one step at a time, with GuideStep).
export type GuideSectionOutline = {
  id: string;
  title: string | null;
  position: number;
  hasImage: boolean;
  hasVideo: boolean;
};

export type GuideStepOutline = {
  id: string;
  title: string;
  position: number;
  sections: GuideSectionOutline[];
};

export type JourneyEntry = {
  id: string;
  version: string;
  // YYYY-MM-DD
  date: string;
  title: string;
  description: string;
  category: JourneyCategory;
  image: PartImage | null;
  linkUrl: string | null;
  createdAt: string;
  updatedAt: string;
};

// ===========================================================================
// Service inputs
// ===========================================================================

export type NewStepInput = {
  title: string;
  // Already sanitized.
  description: string;
  // 1-based; null = at the end.
  position: number | null;
  // Pictures shown in the description (uploaded with POST /posts/content-images).
  contentImageUrls: string[];
};

// undefined = leave as it is.
export type StepChangesInput = {
  title: string | undefined;
  description: string | undefined;
  position: number | undefined;
  // Set together with description.
  contentImageUrls: string[] | undefined;
};

export type NewSectionInput = {
  title: string | null;
  // Already sanitized.
  content: string;
  videoUrl: string | null;
  position: number | null;
  // Pictures shown in the content (uploaded with POST /posts/content-images).
  contentImageUrls: string[];
};

// undefined = leave as it is; null = remove.
export type SectionChangesInput = {
  title: string | null | undefined;
  content: string | undefined;
  videoUrl: string | null | undefined;
  position: number | undefined;
  // true = remove the current image (ignored when a new image is sent).
  removeImage: boolean;
  // Set together with content.
  contentImageUrls: string[] | undefined;
};

export type NewJourneyEntryInput = {
  version: string;
  date: string;
  title: string;
  description: string;
  category: JourneyCategory;
  linkUrl: string | null;
};

export type JourneyEntryChangesInput = {
  version: string | undefined;
  date: string | undefined;
  title: string | undefined;
  description: string | undefined;
  category: JourneyCategory | undefined;
  linkUrl: string | null | undefined;
  removeImage: boolean;
};

// ===========================================================================
// Service results
// ===========================================================================

// Reasons shared by every write on a post's parts.
//   post_not_found  the post doesn't exist (or is hidden)
//   forbidden       not the author (and not a super admin)
//   wrong_category  steps on a non-GUIDE post, journey on a non-PROJECT post
export type GetGuideOutlineResult =
  | { outcome: "found"; steps: GuideStepOutline[] }
  | { outcome: "post_not_found" };

export type GetStepResult =
  | { outcome: "found"; step: GuideStep }
  | { outcome: "post_not_found" }
  | { outcome: "step_not_found" };

// Every step or section write answers with the new outline (positions of other items
// may have moved) and the full step that changed (null after deleting a step).
export type StepWriteResult =
  | { outcome: "done"; steps: GuideStepOutline[]; step: GuideStep | null }
  | { outcome: "post_not_found" }
  | { outcome: "step_not_found" }
  | { outcome: "forbidden" }
  | { outcome: "wrong_category" }
  | { outcome: "too_many_steps" };

export type SectionWriteResult =
  | { outcome: "done"; steps: GuideStepOutline[]; step: GuideStep }
  | { outcome: "post_not_found" }
  | { outcome: "step_not_found" }
  | { outcome: "section_not_found" }
  | { outcome: "forbidden" }
  | { outcome: "wrong_category" }
  | { outcome: "too_many_sections" }
  | { outcome: "invalid_image" }
  | { outcome: "upload_failed" };

export type GetJourneyResult =
  | { outcome: "found"; entries: JourneyEntry[] }
  | { outcome: "post_not_found" };

export type JourneyWriteResult =
  | { outcome: "done"; entry: JourneyEntry }
  | { outcome: "post_not_found" }
  | { outcome: "entry_not_found" }
  | { outcome: "forbidden" }
  | { outcome: "wrong_category" }
  | { outcome: "too_many_entries" }
  | { outcome: "invalid_image" }
  | { outcome: "upload_failed" };

export type JourneyDeleteResult =
  | { outcome: "deleted" }
  | { outcome: "post_not_found" }
  | { outcome: "entry_not_found" }
  | { outcome: "forbidden" };

// One post of the home page's "Top of the week": the usual summary (without the
// viewer's liked/saved state, so the answer is the same for everyone and can be cached)
// and what happened to it this week.
export type TopWeekPost = Omit<PostSummary, "viewer"> & {
  week: {
    likes: number;
    saves: number;
    comments: number;
    points: number;
  };
};

export type TopWeek = {
  posts: TopWeekPost[];
  // The window the counts cover.
  since: string;
  until: string;
};
