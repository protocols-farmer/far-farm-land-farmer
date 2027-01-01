// src/features/learn/learn.ai.appcontext.ts
//
// Learn, phase 7: Whole-App AI context builder.
// When a chat has app_context = true, builds a strictly-scoped <app_context> block with:
//   1. Far Farm Land app guide (all features and routes)
//   2. The member's own Learn shelves, documents, classes, and active/upcoming homework
//   3. Matching pages across ALL Learn documents the member can read (personal + classes)
//   4. Matching PUBLIC published, non-removed community Posts/Guides, Opportunities,
//      and latest App Updates.
// Strictly prevents cross-user leakage: never includes other users' drafts, private
// shelves, private classes, private chat messages, or removed/unpublished content.
import { inspect } from "node:util";
import { pool } from "../../db/psql.ts";
import type { LearnAiSource } from "./learn.types.ts";

const APP_GUIDE_TEXT = `About Far Farm Land: a knowledge-sharing community and learning platform ("a community for curious minds") where people publish ideas, projects, guides, and study together. "Far Farm Land" is just the brand name — it is not a farming or agriculture site.

Far Farm Land features and pages:
- Home & Community Posts (/ , /posts): share Projects (with versioned Journey timelines), Guides (step-by-step sections), Blogs, Articles, Resources, Showcases, and Discussions. Create posts at /posts/create; view liked (/liked), saved (/saved), and your own posts (/posts/my).
- Opportunities (/opportunities): community jobs, contracts, and gigs with filters by work mode and employment type; post new ones at /opportunities/create.
- App Updates (/updates): official platform releases, community announcements, and marketing updates.
- Chat & Calls (/chat): public rooms (/chat/pub/:roomId), private class rooms, friend requests, direct messages (/chat/dm/:roomId), file/voice messages, polls, moderation tools, and 1-to-1 WebRTC voice/video calls.
- Notifications (/notifications): live bell for likes, saves, comments, replies, mentions, class invites, and homework status updates.
- Profile & Account Settings (/profile, /settings): profile, password, Google/GitHub OAuth, sessions, light/dark theme, in-app notifications, email digest preferences, and issue reporting (/report-issue).
- Learn mini-app (/learn):
  - Library (/learn): personal shelves (Grid or wooden Bookshelf view with book styles, colors, decorations, drag-to-reorder), private PDF/Word/text/Markdown uploads, rich notes, full-text search, and read-only share links (/learn/shared/:token).
  - Document Reader (/learn/doc/:id): read PDFs/Word/Markdown/notes with the AI tutor side panel and Listen (Text-to-Speech: free browser voice, Gemini AI, or OpenAI).
  - Ask AI (/learn/ai): general AI chats with optional multi-document reading (up to 5 docs) and Whole-App Assistant mode.
  - Classes (/learn/classes): anyone can create a class with its own private class shelf, private class chat room, join links (instant or approval-gated), in-app invites, and Homework (6-tab teacher / 4-tab student workspace, manual & AI-imported drafts, locked published questions, 4 question types including multi-file/code uploads, due & late dates, server-side timer, 2-decimal manual & marking-scheme AI draft grading, explicit grade release, and multi-round appeals).
  - Audio & Voice Notes: free Browser voice/dictation and Gemini AI or OpenAI voices/transcription (including uploading audio files into notes).
  - Learn Settings (/learn/settings): bring your own Gemini, Claude, and/or OpenAI API keys (with live model syncing), pick default text models, and pick default TTS/STT voice & transcription engines.`;

const APP_CONTEXT_MAX_CHARS = 24000;

export const buildWholeAppContext = async (
  userId: string,
  question: string,
): Promise<{ block: string; docBlocks: string[]; sources: LearnAiSource[] }> => {
  const sections: string[] = [];
  sections.push(APP_GUIDE_TEXT);

  // 1. Member's personal shelves (up to 15)
  try {
    const shelvesRes = await pool.query<{ id: string; name: string; doc_count: number }>(
      `SELECT s.id, s.name, (SELECT count(*)::int FROM learn_documents d WHERE d.shelf_id = s.id) AS doc_count
         FROM learn_shelves s
        WHERE s.owner_id = $1 AND s.class_id IS NULL
        ORDER BY lower(s.name) ASC
        LIMIT 15`,
      [userId],
    );
    if (shelvesRes.rows.length > 0) {
      const lines: string[] = ["Member's personal Learn shelves:"];
      for (const s of shelvesRes.rows) {
        lines.push(`- [shelf:${s.id}] ${s.name} (${s.doc_count} docs) -> /learn?shelf=${s.id}`);
      }
      sections.push(lines.join("\n"));
    }
  } catch (err) {
    process.stderr.write(`[LEARN_APP_CTX] Reading shelves of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
  }

  // 2. Member's classes (up to 15)
  try {
    const classesRes = await pool.query<{
      id: string;
      name: string;
      role: string;
      member_count: number;
      doc_count: number;
    }>(
      `SELECT c.id, c.name, m.role,
              (SELECT count(*)::int FROM learn_class_members cm WHERE cm.class_id = c.id) AS member_count,
              (SELECT count(*)::int FROM learn_documents d JOIN learn_shelves s ON s.id = d.shelf_id WHERE s.class_id = c.id) AS doc_count
         FROM learn_class_members m
         JOIN learn_classes c ON c.id = m.class_id
        WHERE m.user_id = $1
        ORDER BY c.updated_at DESC
        LIMIT 15`,
      [userId],
    );
    if (classesRes.rows.length > 0) {
      const lines: string[] = ["Member's Learn classes:"];
      for (const c of classesRes.rows) {
        lines.push(
          `- [class:${c.id}] ${c.name} (${c.role}, ${c.member_count} members, ${c.doc_count} materials) -> /learn/classes/${c.id}`,
        );
      }
      sections.push(lines.join("\n"));
    }
  } catch (err) {
    process.stderr.write(`[LEARN_APP_CTX] Reading classes of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
  }

  // 3. Member's active / recent homework across their classes (up to 15)
  try {
    const hwRes = await pool.query<{
      id: string;
      class_id: string;
      class_name: string;
      title: string;
      hw_status: string;
      role: string;
      due_at: Date | null;
      closes_at: Date | null;
      sub_status: string | null;
      total_score: number | null;
      max_score: number | null;
    }>(
      `SELECT h.id, h.class_id, c.name AS class_name, h.title, h.status AS hw_status, m.role,
              h.due_at, h.closes_at, s.status AS sub_status,
              s.total_score::double precision AS total_score,
              s.max_score::double precision AS max_score
         FROM learn_class_members m
         JOIN learn_classes c ON c.id = m.class_id
         JOIN learn_homeworks h ON h.class_id = c.id
         LEFT JOIN learn_homework_submissions s ON s.homework_id = h.id AND s.student_id = $1
        WHERE m.user_id = $1
          AND (m.role = 'owner' OR h.status = 'published')
        ORDER BY coalesce(h.due_at, h.closes_at, h.updated_at) ASC
        LIMIT 15`,
      [userId],
    );
    if (hwRes.rows.length > 0) {
      const lines: string[] = ["Member's homework:"];
      for (const h of hwRes.rows) {
        const duePart = h.due_at !== null ? ` due ${h.due_at.toISOString().slice(0, 16).replace("T", " ")} UTC` : "";
        let statusPart = h.hw_status;
        if (h.role !== "owner") {
          if (h.sub_status === null) {
            statusPart = "not started";
          } else if (
            (h.sub_status === "released" || h.sub_status === "appealed") &&
            h.total_score !== null &&
            h.max_score !== null
          ) {
            statusPart = `${h.sub_status} (${h.total_score}/${h.max_score})`;
          } else if (h.sub_status === "graded") {
            statusPart = "submitted";
          } else {
            statusPart = h.sub_status;
          }
        }
        lines.push(
          `- [homework:${h.id}] ${h.title} in ${h.class_name} [${statusPart}${duePart}] -> /learn/classes/${h.class_id}/homework/${h.id}`,
        );
      }
      sections.push(lines.join("\n"));
    }
  } catch (err) {
    process.stderr.write(`[LEARN_APP_CTX] Reading homework of user ${userId} failed: ${inspect(err, { depth: null })}\n`);
  }

  // 4. Matching pages across ALL of the member's accessible Learn documents (personal + classes)
  const docBlocks: string[] = [];
  const sources: LearnAiSource[] = [];
  try {
    const pagesRes = await pool.query<{
      document_id: string;
      title: string;
      page_number: number;
      content: string;
    }>(
      `WITH words AS (
         SELECT string_agg(quote_literal(lexeme), ' | ') AS or_query
           FROM unnest(tsvector_to_array(to_tsvector('english', $2))) AS lexeme
       )
       SELECT d.id AS document_id, d.title, p.page_number, p.content
         FROM words, learn_document_pages p
         JOIN learn_documents d ON d.id = p.document_id
         JOIN learn_shelves s ON s.id = d.shelf_id
        WHERE words.or_query IS NOT NULL
          AND p.search @@ to_tsquery('english', words.or_query)
          AND (
            (s.class_id IS NULL AND d.owner_id = $1)
            OR (s.class_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM learn_class_members cm WHERE cm.class_id = s.class_id AND cm.user_id = $1
            ))
          )
        ORDER BY ts_rank(p.search, to_tsquery('english', words.or_query)) DESC, p.page_number ASC
        LIMIT 5`,
      [userId, question],
    );
    for (const page of pagesRes.rows) {
      const safeTitle = page.title.replace(/["<>\n\r]/g, " ");
      const safeContent = page.content
        .slice(0, 2000)
        .replace(/<\/?\s*(document|selection|context|app_context)\b/gi, "‹$1");
      docBlocks.push(`<document title="${safeTitle}" page="${page.page_number}">\n${safeContent}\n</document>`);
      sources.push({ documentId: page.document_id, title: page.title, page: page.page_number });
    }
  } catch (err) {
    process.stderr.write(`[LEARN_APP_CTX] Searching Learn pages for user ${userId} failed: ${inspect(err, { depth: null })}\n`);
  }

  // 5. Matching PUBLIC published, non-removed community Posts & Guides (up to 5)
  try {
    const postsRes = await pool.query<{
      id: string;
      category: string;
      title: string;
      description: string;
      username: string;
    }>(
      `WITH words AS (
         SELECT string_agg(quote_literal(lexeme), ' | ') AS or_query
           FROM unnest(tsvector_to_array(to_tsvector('english', $1))) AS lexeme
       )
       SELECT p.id, p.category, p.title, p.description, coalesce(u.username, 'member') AS username
         FROM words, posts p
         LEFT JOIN users u ON u.id = p.author_id
        WHERE p.published_at IS NOT NULL
          AND p.removed_at IS NULL
          AND (u.id IS NULL OR (u.delete_after IS NULL AND (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))))
          AND words.or_query IS NOT NULL
          AND p.search_vector @@ to_tsquery('english', words.or_query)
        ORDER BY ts_rank(p.search_vector, to_tsquery('english', words.or_query)) DESC, p.published_at DESC
        LIMIT 5`,
      [question],
    );
    if (postsRes.rows.length > 0) {
      const lines: string[] = ["Matching community Posts & Guides:"];
      for (const p of postsRes.rows) {
        const desc = p.description.replace(/\s+/g, " ").trim().slice(0, 180);
        lines.push(`- [post:${p.id}] (${p.category}) ${p.title} by @${p.username}: ${desc} -> /posts/${p.id}`);
      }
      sections.push(lines.join("\n"));
    }
  } catch (err) {
    process.stderr.write(`[LEARN_APP_CTX] Searching community posts failed: ${inspect(err, { depth: null })}\n`);
  }

  // 6. Matching PUBLIC published, non-removed Opportunities (up to 5)
  try {
    const oppsRes = await pool.query<{
      id: string;
      title: string;
      company_name: string;
      work_mode: string;
      employment_type: string;
      closes_at: Date | null;
    }>(
      `WITH words AS (
         SELECT string_agg(quote_literal(lexeme), ' | ') AS or_query
           FROM unnest(tsvector_to_array(to_tsvector('english', $1))) AS lexeme
       )
       SELECT o.id, o.title, o.company_name, o.work_mode, o.employment_type, o.closes_at
         FROM words, opportunities o
         LEFT JOIN users u ON u.id = o.poster_id
        WHERE o.status = 'published'
          AND o.removed_at IS NULL
          AND o.held_for_reports_at IS NULL
          AND (u.id IS NULL OR (u.delete_after IS NULL AND (u.status = 'active' OR (u.banned_until IS NOT NULL AND u.banned_until <= now()))))
          AND words.or_query IS NOT NULL
          AND o.search_vector @@ to_tsquery('english', words.or_query)
        ORDER BY ts_rank(o.search_vector, to_tsquery('english', words.or_query)) DESC, o.created_at DESC
        LIMIT 5`,
      [question],
    );
    if (oppsRes.rows.length > 0) {
      const lines: string[] = ["Matching published Opportunities:"];
      for (const o of oppsRes.rows) {
        const closes = o.closes_at !== null ? `, closes ${o.closes_at.toISOString().slice(0, 10)}` : "";
        lines.push(
          `- [opportunity:${o.id}] ${o.title} at ${o.company_name} (${o.employment_type}, ${o.work_mode}${closes}) -> /opportunities/${o.id}`,
        );
      }
      sections.push(lines.join("\n"));
    }
  } catch (err) {
    process.stderr.write(`[LEARN_APP_CTX] Searching opportunities failed: ${inspect(err, { depth: null })}\n`);
  }

  // 7. Latest published App Updates (up to 3)
  try {
    const updatesRes = await pool.query<{
      id: string;
      title: string;
      category: string;
      version: string | null;
      published_at: Date;
    }>(
      `SELECT id, title, category, version, published_at
         FROM app_updates
        WHERE published_at IS NOT NULL AND removed_at IS NULL
        ORDER BY published_at DESC
        LIMIT 3`,
    );
    if (updatesRes.rows.length > 0) {
      const lines: string[] = ["Latest Far Farm Land App Updates:"];
      for (const u of updatesRes.rows) {
        let ver = "";
        if (u.version !== null) {
          if (u.version.startsWith("v")) {
            ver = ` ${u.version}`;
          } else {
            ver = ` v${u.version}`;
          }
        }
        lines.push(`- [update:${u.id}] ${u.title}${ver} (${u.category}) -> /updates/${u.id}`);
      }
      sections.push(lines.join("\n"));
    }
  } catch (err) {
    process.stderr.write(`[LEARN_APP_CTX] Reading app updates failed: ${inspect(err, { depth: null })}\n`);
  }

  const combined = sections
    .join("\n\n")
    .slice(0, APP_CONTEXT_MAX_CHARS)
    .replace(/<\/?\s*(app_context|document|selection|context)\b/gi, "‹$1");

  return {
    block: `<app_context>\n${combined}\n</app_context>`,
    docBlocks: docBlocks,
    sources: sources,
  };
};
