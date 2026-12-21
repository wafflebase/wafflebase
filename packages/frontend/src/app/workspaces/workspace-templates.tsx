import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TemplateGallery } from "@/app/templates/template-gallery";
import { useTemplateTab } from "@/app/templates/use-template-tab";
import { workspaceTemplatesMessages } from "./templates.messages";

/**
 * The workspace Templates tab — the Brand Templates / Google org-gallery tier
 * (docs/design/template-gallery.md, Phase 2), plus the public gallery beside it
 * (Phase 3c).
 *
 * Both scopes read the same collection endpoint and render the same grid; the
 * tab only changes which audience is being asked for. Putting the public one
 * here as well as at `/templates` is the Canva shape: a gallery to browse, and
 * the same templates reachable from where you are already choosing one.
 *
 * A card opens `/t/:id` rather than creating a document straight away: that
 * page already owns preview, attribution and the workspace picker, and it is
 * the single place the "use" flow lives whether the visitor arrived from a
 * hand-sent link or from this gallery.
 */
export default function WorkspaceTemplates() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const navigate = useNavigate();
  const t = workspaceTemplatesMessages();
  // `?tab=public&type=board` is how the empty board's "Start from a
  // template" lands on board templates (`board-empty-hint.tsx`).
  const [params] = useSearchParams();
  const initialType = params.get("type");
  // An explicit `?tab=public` wins; otherwise open on the workspace's own
  // templates only when it has some (`useTemplateTab`).
  const askedPublic = params.get("tab") === "public";
  const probed = useTemplateTab(askedPublic ? undefined : workspaceId);
  const initialTab = askedPublic ? "public" : probed;

  // No heading of its own: `Layout`'s `ROUTE_TITLES` already puts "Templates"
  // in the site header for this route, and no other workspace page (Documents,
  // Analytics, Data Sources) repeats its title in the body. The copy-on-use
  // sentence lives where a stranger meets it instead — the public gallery,
  // `/t/:id`, and the picker dialog — rather than being said a fourth time to
  // someone already inside their own workspace.
  return (
    <div className="space-y-4 p-4 lg:p-6">
      {initialTab && (
        <Tabs defaultValue={initialTab}>
          <TabsList>
            <TabsTrigger value="workspace">{t.thisWorkspace}</TabsTrigger>
            <TabsTrigger value="public">{t.publicGallery}</TabsTrigger>
          </TabsList>

          {/* Each pane mounts its own gallery, so the filters you set on one
            audience are never silently applied to the other. Radix unmounts
            the inactive pane, so those filters are discarded rather than
            preserved — which also means the hidden pane issues no request. */}
          <TabsContent value="workspace" className="mt-4">
            <TemplateGallery
              scope="workspace"
              workspaceId={workspaceId}
              selectLabel={t.open}
              onSelect={(card) => navigate(`/t/${card.id}`)}
              initialType={initialType}
              emptyHint={t.workspaceEmpty}
            />
          </TabsContent>

          <TabsContent value="public" className="mt-4">
            <TemplateGallery
              scope="public"
              selectLabel={t.open}
              onSelect={(card) => navigate(`/t/${card.id}`)}
              initialType={initialType}
              emptyHint={t.publicEmpty}
            />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
