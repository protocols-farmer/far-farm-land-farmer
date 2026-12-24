// src/app/(main)/terms/page.tsx
import { Metadata } from "next";
import LegalPage from "@/components/shared/LegalPage";

export const metadata: Metadata = {
  title: "Terms of service",
  description: "The rules for using Far Farm Land.",
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of service"
      description="The agreement between you and Far Farm Land when you use the site. Please read it: by creating an account or using the site, you accept it."
      lastUpdated="December 17, 2026"
      sections={[
        {
          title: "What Far Farm Land is",
          body: "Far Farm Land is a community for people who build with technology on farms and around agriculture. Members share projects, guides, articles, discussions and resources, comment on each other's work, and post job and work opportunities.",
        },
        {
          title: "Your account",
          body: [
            "You need an account to post, comment, like, save, follow or report. You can sign up with an email address and a password, or with Google or GitHub.",
            "Some things, such as posting and commenting, need a verified email address. You are responsible for what happens on your account: keep your password to yourself, and tell us if you think someone else is using it. You can see and end your active sessions in your settings.",
          ],
        },
        {
          title: "Your content",
          body: [
            "You keep the rights to what you post. By posting it, you let Far Farm Land store it, show it to visitors, and make the copies needed to run the site (for example resized pictures and backups).",
            "Only post what you have the right to share. Don't post other people's work as your own, and give credit where it is due.",
          ],
        },
        {
          title: "Drafts and publishing",
          body: "A draft is visible only to you. Publishing a post makes it public, and a published post can't be turned back into a draft (you can still edit or delete it).",
        },
        {
          title: "When you delete your account",
          body: [
            "When you delete your account, you are logged out everywhere and your profile is hidden straight away. The account itself is deleted for good 30 days later. Until then you can change your mind: log in and choose \"Keep my account\", and everything comes back as it was.",
            "Deleting your account removes your profile, your sign-in details, your likes, saves and follows. Posts, comments and opportunities you published stay on the site so that conversations and guides other people rely on still make sense, but they are shown as written by a \"Deleted user\" (from the moment you delete your account) and are no longer linked to you once it is gone. If you want them gone too, delete them before you delete your account.",
          ],
        },
        {
          title: "Opportunities",
          body: [
            "Members can post jobs, internships, seasonal work, contracts and volunteer work. Opportunities from members are checked by a reviewer before they are public; content creators and admins publish directly.",
            "When you post an opportunity you promise that it is real, that you are allowed to post it, and that the pay and details are honest. Never ask applicants to pay to apply or to get the job.",
            "Far Farm Land does not hire anyone and is not part of any agreement between a poster and an applicant. Check an employer before sharing personal documents, and report anything that looks wrong. Several reports hide an opportunity until a reviewer looks at it.",
          ],
        },
        {
          title: "What's not allowed",
          body: "The acceptable use policy lists what isn't allowed. In short:",
          points: [
            "harassment, hate, threats or sharing someone's private information;",
            "spam, scams, fake opportunities and misleading content;",
            "malware, or attacking, overloading or scraping the site;",
            "pretending to be someone else, or getting around a ban.",
          ],
        },
        {
          title: "Moderation",
          body: "We may edit, hide or remove content, and limit, suspend or ban accounts that break these terms or harm the community. When we can, we tell you why. Some limits are automatic, such as how many posts, comments or opportunities can be created in a short time.",
        },
        {
          title: "Links and other sites",
          body: "Posts and opportunities can link to other websites, and project pages can show public information from GitHub. We don't control those sites and aren't responsible for them.",
        },
        {
          title: "No guarantees",
          body: "Far Farm Land is offered as it is. We work to keep it running and your data safe, but we can't promise it will always be available or free of mistakes, and we aren't responsible for advice, guides or opportunities posted by members. Follow guides at your own risk, especially when they involve machinery, electricity or chemicals.",
        },
        {
          title: "Changes to these terms",
          body: "We may update these terms as the site grows. When a change matters, we'll say so on the site before it applies. Using the site after that means you accept the new terms.",
        },
        {
          title: "Contact",
          body: "Questions about these terms? Use the contact page.",
        },
      ]}
    />
  );
}
