// src/app/(main)/terms/page.tsx
import type { Metadata } from "next";
import LegalPage from "@/components/shared/LegalPage";

export const metadata: Metadata = {
  title: "Terms of service",
  description: "The rules for using Far Farm Land's community, chat, calls, opportunities, and Learn spaces.",
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of service"
      description="The agreement between you and Far Farm Land when you use the site. Please read it: by creating an account or using the site, you accept it."
      lastUpdated="December 31, 2026"
      sections={[
        {
          title: "What Far Farm Land is",
          body: "Far Farm Land is a knowledge-sharing community and learning platform where people publish projects, step-by-step guides, blogs, articles, showcases, discussions, and resources, connect in real-time chat and 1-to-1 calls, share job and contract opportunities, and study together in personal libraries and classes.",
        },
        {
          title: "Your account",
          body: [
            "You need an account to post, comment, like, save, follow, chat, call, report, or use Learn. You can sign up with an email address and a password, or with Google or GitHub.",
            "Creating content, sending messages, uploading files, and creating classes or homework require a verified email address. You are responsible for what happens on your account: keep your password to yourself, and tell us if you think someone else is using it. You can view and end your active sessions any time in Settings.",
          ],
        },
        {
          title: "Your content",
          body: [
            "You keep the rights to what you post and upload. By publishing public content, you let Far Farm Land store it, display it to visitors, and make the technical copies needed to run the site (such as resized images, search indexes, and backups).",
            "Only post or upload material you have the right to share, including PDFs, documents, code files, and audio clips in Learn or Chat. Don't pass off other people's work as your own, and give credit where it is due.",
          ],
        },
        {
          title: "Drafts and publishing",
          body: "A post draft is visible only to you. Publishing makes it public, and a published post cannot be turned back into a draft (you can still edit or delete it). Similarly, homework questions in Learn lock once published so every student sees the same assignment.",
        },
        {
          title: "Chat, rooms and calls",
          body: [
            "Verified members can create public chat rooms and appoint moderators to manage room rules, timeouts, kicks, bans, and message reports. Direct messages and 1-to-1 voice/video calls are available between friends, and blocking works both ways.",
            "Private class chat rooms are tied to class membership: leaving, being removed, or being banned from a class immediately revokes access to that class's chat room.",
          ],
        },
        {
          title: "Learn, classes, homework and BYOK AI",
          body: [
            "Learn provides personal study libraries, read-only share links, independent study classes, and homework tools. Far Farm Land is a community learning platform, not an accredited school, and class owners are solely responsible for their class materials, assignments, grading decisions, and appeals.",
            "All AI features in Learn (AI tutor, Whole-app mode, AI audio voices/transcription, draft question extraction, rubric suggestions, and AI draft grading) run strictly on API keys that you provide directly to Google Gemini, Anthropic Claude, or OpenAI. You are responsible for your own API provider account, billing, usage limits, and compliance with that provider's terms.",
            "AI responses and AI-drafted homework grades can be inaccurate or incomplete. You are responsible for reviewing AI outputs before relying on them; teachers must review, save, and explicitly release grades to students.",
          ],
        },
        {
          title: "Opportunities",
          body: [
            "Members can post jobs, internships, contracts, gigs, and volunteer roles. Opportunities from regular members are reviewed before becoming public; content creators and admins publish directly.",
            "When you post an opportunity you promise that it is real, that you are allowed to post it, and that the pay and details are honest. Never ask applicants to pay to apply or get hired.",
            "Far Farm Land does not hire anyone and is not part of any agreement between a poster and an applicant. Verify an employer before sharing personal documents, and report anything suspicious. Multiple reports hold an opportunity for review.",
          ],
        },
        {
          title: "When you delete your account",
          body: [
            "When you delete your account, you are logged out everywhere and your profile is hidden immediately. The account is permanently deleted 30 days later; until then, logging in lets you choose \"Keep my account\" to restore it.",
            "Permanent deletion removes your profile, sign-in credentials, encrypted AI keys, personal Learn shelves/files/AI chats, notifications, likes, saves, and follows. Published posts, comments, opportunities, and chat messages remain as \"Deleted user\" (not linked to you) so community guides and discussions stay intact. Delete them beforehand if you want them removed too.",
          ],
        },
        {
          title: "What's not allowed",
          body: "Our Acceptable Use Policy sets out what isn't allowed. In short:",
          points: [
            "harassment, hate, threats, or sharing someone's private information;",
            "spam, scams, fake opportunities, or misleading content;",
            "malware, exploit files, automated scraping, or attacking/overloading the site;",
            "impersonating others, abusing stolen API keys, or evading bans.",
          ],
        },
        {
          title: "Moderation and appeals",
          body: "We may edit, hide, or remove content, and limit, suspend, or ban accounts that break these terms or harm the community. When we take action against your account or content, we explain why, and you can submit an appeal from the Appeals page. Some protections are automatic, including rate limits on logins, messages, posts, and uploads.",
        },
        {
          title: "Links and third-party services",
          body: "Posts, opportunities, and Learn materials can link to external websites, and projects can display public GitHub repository information. We don't control external sites or third-party AI providers and aren't responsible for their availability or content.",
        },
        {
          title: "No guarantees",
          body: "Far Farm Land is provided as is. We work hard to keep it reliable and secure, but we can't guarantee uninterrupted availability or error-free software, and we aren't responsible for advice, guides, code, classes, AI outputs, or opportunities posted by members. Follow community guides and run shared code at your own risk.",
        },
        {
          title: "Changes to these terms",
          body: "We may update these terms as Far Farm Land grows. When a change matters, we'll announce it on the site before it takes effect. Continuing to use the site after that means you accept the updated terms.",
        },
        {
          title: "Contact",
          body: "Questions about these terms? Use the contact page.",
        },
      ]}
    />
  );
}
