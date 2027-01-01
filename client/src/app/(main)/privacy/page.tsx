// src/app/(main)/privacy/page.tsx
import type { Metadata } from "next";
import LegalPage from "@/components/shared/LegalPage";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "What Far Farm Land collects across community, chat, calls, and Learn, why we need it, and your rights.",
};

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      description="What we collect, why we need it, who helps us run the site, and what you can do about it."
      lastUpdated="December 31, 2026"
      sections={[
        {
          title: "The short version",
          body: "We collect only what is needed to run your account, show what you publish, power real-time chat and calls, and operate your Learn library and classes. We don't sell your data, we don't show ads, and we don't use third-party analytics or tracking.",
        },
        {
          title: "Your account",
          body: "When you sign up we store:",
          points: [
            "your email address, to sign you in and send account emails (verification codes, password resets, security notices, and the optional digests you keep on);",
            "your password, only as a secure one-way argon2 hash: nobody can read it, us included;",
            "if you sign in with Google or GitHub: the account id and email address that provider shares with us;",
            "your username, display name, theme choice, and anything you add to your profile (picture, banner, bio, title, location and links);",
            "your in-app notification switches and email topic preferences (news and offers, platform updates, opportunity digest, and daily activity digest, all toggleable any time in Settings or via one-click unsubscribe links).",
          ],
        },
        {
          title: "What you publish",
          body: "Posts, guides, project journeys, comments, opportunities, and official updates are stored so they can be shown, together with your likes, saves, and follows. Drafts are visible only to you. Pictures you upload are stored with our file host.",
        },
        {
          title: "Chat, direct messages and calls",
          body: "When you use Chat:",
          points: [
            "messages, polls, reactions, voice clips, and file attachments in public rooms, private class rooms, and friend direct messages are stored so participants can read them;",
            "room moderation logs keep join and leave events for 30 days, and moderation actions (including deleted message text for moderator review) for 90 days;",
            "1-to-1 voice and video calls connect directly browser-to-browser via WebRTC (or through a relay server when networks block direct connections). Calls are never recorded; only a call summary card (voice or video, outcome, and length) is saved in the conversation.",
          ],
        },
        {
          title: "Learn: libraries, classes, homework and AI",
          body: "When you use Learn:",
          points: [
            "your personal shelves, notes, and uploaded files (PDF, Word, text, Markdown) are private to you unless you turn on a secret read-only share link. Turning sharing off revokes that link immediately;",
            "in classes you own or join, class materials, homework questions, your answers and uploaded homework files, grades, feedback, and appeal history are visible only to you and the class owner (class owners also have a 90-day membership and moderation history log, and private marking schemes that students never see);",
            "Far Farm Land has no shared AI key. If you add your own Google Gemini, Anthropic Claude, or OpenAI API key in Learn settings, it is stored encrypted (AES-256-GCM bound to your account and provider) and never sent back in full (only the last 4 characters are shown);",
            "when you ask the AI tutor, generate speech/transcriptions, or run homework AI extraction or AI draft grading, the prompt and relevant material (selected pages or passages, optional screenshot, audio clip, or homework/marking-scheme text, plus your shelves, classes, homework, and matching public community items only if you turn on Whole-app mode) are sent to the AI provider you selected under your own API key and that provider's terms.",
          ],
        },
        {
          title: "Keeping your account safe",
          body: "To protect accounts and the site we keep:",
          points: [
            "for each signed-in session: when it started, the IP address and the browser it came from, so you can see your sessions in your settings and end any of them. A session ends after 30 days without use, and after 90 days at most;",
            "short-lived rate-limit counters per account and per IP address (for example failed logins, uploads, and messages), used to stop abuse. They expire automatically after seconds, minutes, or hours;",
            "when you choose a password, its strength is checked against known leaked passwords. Only the first 5 characters of a hash are sent, so the password itself never leaves our server.",
          ],
        },
        {
          title: "Notifications, views and reports",
          body: [
            "In-app bell notifications are kept for 90 days and pruned automatically.",
            "To count a view of a post once and not on every reload, we remember the account (or, for signed-out visitors, the IP address) that viewed it for 6 hours. The count is anonymous, and your own views of your own posts aren't counted.",
            "When you report a post, comment, opportunity, or chat message, moderators or reviewers see who reported it so they can prevent abuse; the reported member does not.",
          ],
        },
        {
          title: "Cookies and your browser",
          body: [
            "We use only 3 strictly necessary, httpOnly security cookies: a short-lived access cookie to keep you signed in, a rotating refresh cookie restricted to our auth endpoint, and a temporary state cookie during Google or GitHub sign-in. Page scripts cannot read them.",
            "We do not set advertising, analytics, or third-party tracking cookies, which is why we don't show a tracking consent popup. Your browser also stores a few local preferences on your own device (such as your theme and in-progress writing drafts) so a refresh doesn't lose your work.",
          ],
        },
        {
          title: "Who helps us run the site",
          body: "We share only what each service needs to do its job:",
          points: [
            "Cloudinary, for uploaded images, chat attachments/voice clips, and private Learn library and homework files;",
            "Resend, to deliver account emails and optional digests (and handle bounce/complaint suppression);",
            "Cloudflare (Realtime TURN and Turnstile), to relay encrypted 1-to-1 WebRTC voice/video calls when direct connections are blocked and to protect public sign-up and password-reset forms from automated bots without advertising or tracking cookies;",
            "Google and GitHub, only if you choose to sign in with them;",
            "GitHub's public API, to display public metadata for repositories linked from project posts (no personal data is sent);",
            "Google Gemini, Anthropic Claude, or OpenAI, only if you add your own API key and actively use Learn's AI tutor, audio TTS/STT, or homework AI tools;",
            "our database, Redis cache, and hosting providers, which store the data described here.",
          ],
        },
        {
          title: "Your choices and rights",
          body: "You can, at any time:",
          points: [
            "see and change your profile, email address, theme, and password in Settings;",
            "turn individual in-app notifications and email topics on or off;",
            "see your signed-in sessions and end any of them (or log out everywhere);",
            "add, refresh, or permanently delete your encrypted AI keys in Learn settings;",
            "edit or delete what you published, turn off Learn share links, leave classes, or delete your shelves and files;",
            "delete your account.",
          ],
        },
        {
          title: "When you delete your account",
          body: [
            "Your sessions end and your profile is hidden straight away. For 30 days we keep the account so you can change your mind: logging in offers to keep it. After 30 days, your profile, sign-in details, encrypted AI keys, personal Learn shelves/files/AI chats, notifications, likes, saves, and follows are permanently removed, and deleted files are queued for removal from file storage.",
            "Published posts, comments, opportunities, and chat messages stay so that discussions and guides other people rely on still make sense. They are shown as written by a \"Deleted user\" and are no longer linked to you. Delete them first if you want them gone too.",
          ],
        },
        {
          title: "How long we keep things",
          body: "Account data is kept while your account exists. Sessions, rate-limit counters, view deduplication keys, 90-day notifications, 30/90-day chat activity logs, and 90-day class audit logs expire automatically as described above. Backups made to protect against data loss are overwritten over time.",
        },
        {
          title: "Children",
          body: "Far Farm Land is not meant for children under 13, and we don't knowingly collect their data. If you believe a child has an account, please contact us.",
        },
        {
          title: "Changes and contact",
          body: "If we change how we handle data, we'll update this page and, when the change matters, announce it on the site. Questions or requests? Use the contact page.",
        },
      ]}
    />
  );
}
