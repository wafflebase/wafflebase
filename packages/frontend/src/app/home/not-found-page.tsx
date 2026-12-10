import { useEffect } from "react";
import { Link } from "react-router-dom";
import { setPageTitle } from "@/lib/page-title";
import { MarketingPage } from "./marketing-page";
import { BrandNotice } from "./primitives/brand-notice";
import { WbButton } from "./primitives/wb-button";

/**
 * The `*` route: any URL no route claims, signed in or not.
 *
 * It sits on the brand layer, outside `PrivateRoute` and `Layout`, because it
 * has to answer a stranger too, and because a mistyped path under `/w/…` is
 * not a workspace screen with a missing body but no screen at all. The way
 * out is `/`, which already resolves to the visitor's workspace when they are
 * signed in (`HomeOrRedirect`) and to the landing page when they are not; the
 * nav beside it offers the same choice by name.
 */
export default function NotFoundPage() {
  useEffect(() => {
    setPageTitle("Page not found — Wafflebase");
  }, []);

  return (
    <MarketingPage>
      <BrandNotice
        title="Page not found"
        actions={
          <WbButton asChild variant="primary">
            <Link to="/">Go to Wafflebase</Link>
          </WbButton>
        }
      >
        This link does not lead anywhere. It may be mistyped, or the page has
        moved.
      </BrandNotice>
    </MarketingPage>
  );
}
