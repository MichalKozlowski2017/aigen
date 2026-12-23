import { StudioChrome } from "@/components/studio/studio-chrome";

export default function StudioLayout({ children }: { children: React.ReactNode }) {
  return <StudioChrome>{children}</StudioChrome>;
}
