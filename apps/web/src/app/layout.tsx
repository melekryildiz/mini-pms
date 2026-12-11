import './global.css';

export const metadata = {
  title: 'Mini PMS',
  description: 'Power Management System',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="tr" suppressHydrationWarning>
      <head>
        {/* Read the saved preference before painting the page. Light is the default. */}
        <script
          dangerouslySetInnerHTML={{
            __html: "if (document.cookie.split('; ').includes('mini-pms-theme=dark')) document.documentElement.dataset.theme = 'dark';",
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
