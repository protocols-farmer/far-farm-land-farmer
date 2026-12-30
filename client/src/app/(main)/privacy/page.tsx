// src/app/(main)/privacy/page.tsx
import { Metadata } from "next";
import LegalPage from "@/components/shared/LegalPage";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "What Far Farm Land collects, why, and what you can do about it.",
};

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      description="What we collect, why we need it, who helps us run the site, and what you can do about it."
      lastUpdated="December 17, 2026"
      sections={[
        {
          title: "The short version",
          body: "We collect what is needed to run your account and show what you publish. We don't sell your data, we don't show ads, and we don't use third-party analytics or tracking.",
        },
        {
          title: "Your account",
          body: "When you sign up we store:",
          points: [
            "your email address, to sign you in and send account emails (verification codes, password resets, security notices);",
            "your password, only as a secure one-way hash: nobody can read it, us included;",
            "if you sign in with Google or GitHub: the account id and the email address that provider shares with us;",
            "your username, display name and anything you add to your profile (picture, banner, bio, title, location and links);",
            "whether you want occasional news emails (on by default; you can turn them off any time in your settings).",
          ],
        },
        {
          title: "What you publish",
          body: "Posts, guides, project journeys, comments, opportunities and updates are stored so they can be shown, together with your likes, saves and follows. Drafts are only visible to you. Pictures you upload are stored with our image host.",
        },
        {
          title: "Keeping your account safe",
          body: "To protect accounts and the site we keep:",
          points: [
            "for each signed-in session: when it started, the IP address and the browser it came from, so you can see your sessions in your settings and end them. A session ends after 30 days without use, and after 90 days at most;",
            "short-lived counters of attempts per account and per IP address (for example failed logins), used to slow down attackers. They expire on their own after minutes or hours;",
            "when you choose a password, its strength is checked against known leaked passwords. Only the first 5 characters of a hash of it are sent, so the password itself never leaves our server.",
          ],
        },
        {
          title: "Views and reports",
          body: [
            "To count a view of a post once and not on every reload, we remember the account (or, for visitors without an account, the IP address) that viewed it for 6 hours. The count itself is anonymous; your own views of your own posts aren't counted.",
            "When you report an opportunity, the reviewers see that you reported it. The poster doesn't.",
          ],
        },
        {
          title: "Cookies and your browser",
          body: "We use only the cookies needed to keep you signed in. They can't be read by scripts on the page. Your browser also keeps a few things on your own device: your theme, and unfinished writing so a refresh doesn't lose it. None of it is used for tracking.",
        },
        {
          title: "Who helps us run the site",
          body: "We share only what each service needs to do its job:",
          points: [
            "an image host, for the pictures you upload (profile pictures, post images, company logos);",
            "an email service, to deliver account emails;",
            "Google and GitHub, only if you choose to sign in with them;",
            "GitHub's public API, to show public information about repositories linked from projects (no personal data is sent);",
            "our database, cache and hosting providers, which store the data described here.",
          ],
        },
        {
          title: "Your choices and rights",
          body: "You can, at any time:",
          points: [
            "see and change your profile, email address and password in your settings;",
            "turn news emails on or off;",
            "see your signed-in sessions and end any of them;",
            "edit or delete what you published;",
            "delete your account.",
          ],
        },
        {
          title: "When you delete your account",
          body: [
            "Your sessions end and your profile is hidden straight away. For 30 days we keep the account so you can change your mind: logging in offers to keep it. After that, your profile, sign-in details, likes, saves and follows are removed, and your profile pictures are deleted from our image host.",
            "Posts, comments and opportunities you published stay, so that discussions and guides other people rely on still make sense. They are shown as written by a \"Deleted user\" and are no longer linked to you. Delete them first if you want them gone too.",
          ],
        },
        {
          title: "How long we keep things",
          body: "Account data is kept while your account exists. Sessions, attempt counters and view records expire on their own as described above. Backups made to protect against data loss are overwritten over time.",
        },
        {
          title: "Children",
          body: "Far Farm Land is not meant for children under 13, and we don't knowingly collect their data. If you believe a child has an account, please contact us.",
        },
        {
          title: "Changes and contact",
          body: "If we change how we handle data, we'll update this page and, when the change matters, say so on the site. Questions or requests? Use the contact page.",
        },
      ]}
    />
  );
}
