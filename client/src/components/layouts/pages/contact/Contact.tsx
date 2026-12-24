// src/components/layouts/pages/contact/Contact.tsx
import { Page, PageHeader } from "@/components/shared/Page";

const channels = [
  {
    title: "Email",
    href: "mailto:protocolsfarmer@gmail.com",
    value: "protocolsfarmer@gmail.com",
    note: "Best for support, questions and security reports.",
  },
  {
    title: "Phone and WhatsApp",
    href: "tel:+250790931024",
    value: "+250790931024",
    note: "For quick questions.",
  },
  {
    title: "X",
    href: "https://x.com/protocolsfarmer",
    value: "@protocolsfarmer",
    note: "News, and a quick way to say hello.",
  },
];

export default function Contact() {
  return (
    <Page width="narrow">
      <PageHeader
        title="Contact"
        description="Questions, support, a security report, or want to help fund Far Farm Land? Reach out here."
      />
      <div className="grid gap-4 sm:grid-cols-2">
        {channels.map(({ title, href, value, note }) => (
          <a
            key={title}
            href={href}
            {...(href.startsWith("https://") ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            className="block space-y-1 border bg-card p-6 transition-colors hover:border-primary"
          >
            <p className="text-sm text-muted-foreground">{title}</p>
            <p className="break-all text-lg font-semibold text-foreground">{value}</p>
            <p className="text-sm text-muted-foreground">{note}</p>
          </a>
        ))}
      </div>
    </Page>
  );
}
