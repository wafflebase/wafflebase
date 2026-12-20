import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { scrollToHashTarget } from "./hash-scroll";
import { NavBar } from "./nav-bar";
import { HeroSection } from "./hero-section";
import { DemoSection } from "./demo-section";
import { FeaturesSection } from "./features-section";
import { ChatSection } from "./chat-section";
import { UseCasesSection } from "./use-cases-section";
import { InteropSection } from "./interop-section";
import { WhySection } from "./why-section";
import { AgentsSection } from "./agents-section";
import { DeveloperSection } from "./developer-section";
import { AppsSection } from "./apps-section";
import { OpenSourceSection } from "./opensource-section";
import { Footer } from "./footer";
import { useBrandFonts } from "@/lib/brand-fonts";
import { useBrandGround } from "./brand-ground";
import { setPageTitle } from "@/lib/page-title";
import { homeMessages } from "./messages";

export default function HomePage({
  workspacePath,
}: {
  workspacePath: string | null;
}) {
  const { hash } = useLocation();
  useBrandFonts();
  useBrandGround();

  useEffect(() => {
    setPageTitle(homeMessages().pageTitle);
  }, []);

  // Arriving from `/templates` at `/#features`: the browser resolved the hash
  // before this page existed, so nothing scrolled. See `hash-scroll.ts`.
  useEffect(() => {
    if (hash) scrollToHashTarget(hash.slice(1));
  }, [hash]);

  return (
    // Nav and footer sit beside `<main>`, not inside it, so they keep their
    // navigation and contentinfo landmarks (the same shape as MarketingPage).
    <div className="bg-[color:var(--wb-bg)]">
      <NavBar workspacePath={workspacePath} />
      <main>
        <HeroSection workspacePath={workspacePath} />
        <DemoSection />
        <AgentsSection />
        <FeaturesSection />
        <ChatSection />
        <UseCasesSection />
        <InteropSection />
        <WhySection />
        <DeveloperSection />
        <AppsSection />
        <OpenSourceSection />
      </main>
      <Footer />
    </div>
  );
}
