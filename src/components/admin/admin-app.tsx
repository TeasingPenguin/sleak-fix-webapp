"use client";
import { OperationsPanel } from "@/components/operations";
import { Inbox } from "@/components/inbox";

import { Bell, CalendarClock, Check, ChevronDown, CircleUserRound, ContactRound, ExternalLink, Eye, HardHat, Hourglass, IdCard, Kanban, KeyRound, Link2, LogOut, Map as MapIcon, MapPinPlus, MoreHorizontal, Percent, Plug, Plus, ReceiptText, ScanFace, Search, ShieldCheck, Table2, Trash2, Undo2, UserRound, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import useSWR, { mutate as mutateAll } from "swr";
import { CustomerJobSection } from "@/components/customer/customer-tracker";
import { PricesFooter } from "@/components/customer/price-options";
import { TrackerPanel } from "@/components/customer/tracker-panel";
import { PeopleLayer, type MapPerson } from "@/components/map/people-layer";
import { MapStage, type StageHandle, type StageTab } from "@/components/shell/map-stage";
import { TradeJobSection } from "@/components/trade/trade-job-section";
import { TRADE_TABS } from "@/components/trade/tabs";
import { api, ApiFailure, errorMessage } from "@/lib/client/api";
import { useEscape, useHydrated, useIsDesktop, useMediaQuery, useNow } from "@/lib/client/hooks";
import { useFeed } from "@/lib/client/use-feed";
import { cn } from "@/lib/cn";
import { isWonStatus } from "@/lib/categories";
import { firstName, timeAgo } from "@/lib/format";
import { ID_STAGES } from "@/lib/idcheck";
import { DEFAULT_MARGIN_PERCENT, formatPercent } from "@/lib/money";
import { DEFAULT_PAY_TERMS } from "@/lib/terms";
import { facetsOf, matchPeople, peopleFrom, type PeopleFilter, type Person } from "@/lib/people";
import type { ActivityDTO, AdminFeed, AdminJob, CustomerFeed, IdCheckDTO, IdStage, JobDTO, TradeFeed, TradesmanDTO } from "@/lib/types";
import { Button } from "../ui/button";
import { ConfirmDialog } from "../ui/dialog";
import { Logo } from "../ui/logo";
import { Menu, MenuItem, MenuSeparator } from "../ui/menu";
import { Segmented } from "../ui/segmented";
import { Tooltip } from "../ui/tooltip";
import { AdminJobSection } from "./admin-job-section";
import { Board } from "./board";
import { ApiKeysDialog } from "./api-keys";
import { BulkBar } from "./bulk-bar";
import { ConnectionsDialog } from "./connections";
import { MarginDialog } from "./customer-price";
import { PayTermsDialog } from "./pay-terms";
import { IdBoard, IdMapCard, IdPanel, IdSheet, searchChecks, whoOf, type ReviewStart } from "./id-checks";
import { IdReview } from "./id-review";
import { JobEditor, type EditorTarget, type PickedPlace } from "./job-editor";
import { LinksDrawer, type DrawerTab } from "./links-drawer";
import { useJobMover } from "./moves";
import { KIND_COLOR, PeopleFinder, PersonCard } from "./people-finder";
import { ProfileDialog } from "./profile-dialog";
import { Sheet } from "./sheet";
import { AlertButton, TextTradesDialog } from "./text-trades";

type Mode = "admin" | "tradesman" | "customer" | "id";
/** The three ways the admin can look at the same jobs, or at the same list of IDs to check. */
type View = "map" | "board" | "sheet";
const VIEWS: View[] = ["map", "board", "sheet"];

const ADMIN_TABS: StageTab[] = [
  { id: "open", label: "Open", filter: (j) => j.status === "open" || j.status === "paused", empty: { title: "No open jobs", body: "Add one yourself, or send a customer a link and it will land here." } },
  { id: "awarded", label: "Awarded", filter: (j) => isWonStatus(j.status), empty: { title: "Nothing awarded yet", body: "A job moves here when a price is accepted, by the customer or by you." } },
  { id: "archived", label: "Archive", filter: (j) => j.status === "archived", empty: { title: "The archive is empty", body: "Jobs you archive are kept here, off the map." } },
];

const CUSTOMER_TABS: StageTab[] = [{ id: "all", label: "Your job", filter: () => true, empty: { title: "Nothing here yet", body: "Your job will appear once it has been sent." } }];

/** One person's jobs on the map: every one of them, whatever stage it is at and whichever trades are ticked. */
const FOCUS_TABS: StageTab[] = [{ id: "all", label: "All", filter: () => true, everyTrade: true, empty: { title: "No jobs to show", body: "Press Back to all jobs over the map." } }];

/** For the screens whose list isn't jobs at all. The stage still needs a tab to stand on. */
const NO_TABS: StageTab[] = [{ id: "all", label: "All", filter: () => true, empty: { title: "", body: "" } }];

/** The mark in the corner of somebody's pin on the ID map, by how far their check has got. */
const ID_MARK: Record<IdStage, ReactNode> = {
  part: <Hourglass className="size-[11px]" strokeWidth={2.6} />,
  ready: <ScanFace className="size-[11px]" strokeWidth={2.6} />,
  sent_back: <Undo2 className="size-[11px]" strokeWidth={2.6} />,
  verified: <Check className="size-[11px]" strokeWidth={3.2} />,
};

const adminSearch = (job: JobDTO) => (job.role === "admin" ? `${job.customer.name} ${job.customer.phone} ${job.postcode} ${job.addressLine}` : "");

/**
 * The admin's control panel: the same map everyone else gets, plus the tools
 * to add jobs, hand out links and pick winners. The pill at the top switches
 * to exactly what a chosen tradesman or customer sees, by loading their feed
 * through their own endpoints, so the preview can't drift from the real thing.
 * Its fourth setting is the admin's own list of IDs to check.
 *
 * Choosing which tradesman or customer to see opens a finder in place of the
 * job list, and puts the people it finds on the map in place of the jobs.
 */
export function AdminApp({ initialFeed }: { initialFeed: AdminFeed }) {
  const router = useRouter();
  const stage = useRef<StageHandle>(null);
  const clock = useNow();
  const isDesktop = useIsDesktop();
  // The view switch sits in the top bar where there is room, and in a strip under it on a phone or a tablet.
  // Until the page is running in the browser the screen size isn't known, so CSS decides; after that, exactly one is drawn.
  const hydrated = useHydrated();
  const roomy = useMediaQuery("(min-width: 1024px)");

  const [mode, setMode] = useState<Mode>("admin");
  const [view, setView] = useState<View>("map");
  const [asTradesman, setAsTradesman] = useState<string | null>(null);
  const [asToken, setAsToken] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<DrawerTab | null>(null);
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<PickedPlace | null>(null);
  const [confirmDemo, setConfirmDemo] = useState(false);
  const [marginOpen, setMarginOpen] = useState(false);
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [apiKeysOpen, setApiKeysOpen] = useState(false);
  const [payTermsOpen, setPayTermsOpen] = useState(false);
  const [clearingDemo, setClearingDemo] = useState(false);
  // Looking for somebody to see the app as: the finder is open, and the map shows people instead of jobs.
  const [finding, setFinding] = useState(false);
  const [filter, setFilter] = useState<PeopleFilter>({ query: "", kinds: ["tradesman"], towns: [], trades: [] });
  // Whoever is picked out on a map of people: somebody being looked for, or somebody whose ID is waiting.
  const [personKey, setPersonKey] = useState<string | null>(null);
  const [hoveredPerson, setHoveredPerson] = useState<string | null>(null);
  const [textingAbout, setTextingAbout] = useState<string | null>(null);
  const [idSearch, setIdSearch] = useState("");
  // Just one person's jobs on the map, chosen from Tradesmen or Customers.
  const [focus, setFocus] = useState<{ title: string; ids: string[]; key: number } | null>(null);
  const [profileFor, setProfileFor] = useState<string | null>(null);
  const [review, setReview] = useState<{ id: string; start: ReviewStart } | null>(null);

  const admin = useFeed<AdminFeed>("/api/admin", initialFeed);
  const tradesmenQuery = useSWR<{ tradesmen: TradesmanDTO[] }, ApiFailure>("/api/admin/tradesmen", (url: string) => api(url), { refreshInterval: 15_000 });
  const activityQuery = useSWR<{ events: ActivityDTO[]; hasDemoData: boolean; codesToPassOn: number; idChecksWaiting: number; now: number }, ApiFailure>("/api/admin/activity", (url: string) => api(url), { refreshInterval: 8000 });
  // Only asked for while it is being looked at. The number on the pill comes with the activity above.
  const idQuery = useSWR<{ checks: IdCheckDTO[] }, ApiFailure>(mode === "id" ? "/api/admin/id-checks" : null, (url: string) => api(url), { refreshInterval: 10_000 });

  const tradesmen = useMemo(() => tradesmenQuery.data?.tradesmen ?? [], [tradesmenQuery.data]);
  const activeTradesmen = tradesmen.filter((t) => t.active);
  const adminJobs = useMemo(() => admin.feed?.jobs ?? [], [admin.feed]);
  const marginPercent = admin.feed?.marginPercent ?? DEFAULT_MARGIN_PERCENT;

  // Who the preview shows. Falls back to the first sensible choice so the pill always has something to show.
  const tradesman = tradesmen.find((t) => t.id === asTradesman) ?? activeTradesmen[0] ?? tradesmen[0] ?? null;
  const trackable = adminJobs.filter((j) => j.linkToken && j.status !== "archived");
  const customerJob = adminJobs.find((j) => j.linkToken && j.linkToken === asToken) ?? trackable[0] ?? null;
  const token = customerJob?.linkToken ?? null;

  const previewBase = mode === "tradesman" ? (tradesman ? `/api/t/${tradesman.urlKey}` : null) : mode === "customer" ? (token ? `/api/c/${token}` : null) : null;
  const preview = useFeed<TradeFeed | CustomerFeed>(previewBase);

  // Signed out elsewhere, or the passcode changed: back to the door.
  const signedOut = admin.error?.status === 401;
  useEffect(() => {
    if (signedOut) router.replace("/admin");
  }, [signedOut, router]);

  const refreshAll = () => Promise.all([admin.refresh(), preview.refresh(), tradesmenQuery.mutate(), activityQuery.mutate(), idQuery.mutate()]);
  const mover = useJobMover(adminJobs, refreshAll);

  // Come back to whichever view was last in use on this device.
  useEffect(() => {
    const stored = window.localStorage.getItem("sf:view") as View | null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading localStorage has to wait for the browser
    if (stored && VIEWS.includes(stored)) setView(stored);
  }, []);
  const changeView = (next: View) => {
    setFocus(null);
    setView(next);
    setPicking(false);
    window.localStorage.setItem("sf:view", next);
  };
  /** Shows a job on the map, from wherever the admin happens to be. */
  const showOnMap = (jobId: string) => {
    switchMode("admin");
    changeView("map");
    requestAnimationFrame(() => stage.current?.select(jobId));
  };

  const now = Math.max(clock, admin.feed?.now ?? 0);
  // While it is people on the map, there are no jobs on it.
  const peopleOnMap = finding || (mode === "id" && view === "map");
  const focused = useMemo(() => (focus ? admin.feed?.jobs.filter((job) => focus.ids.includes(job.id)) : undefined), [focus, admin.feed]);
  const jobs: JobDTO[] | undefined = mode === "id" || finding ? [] : mode === "admin" ? (focused ?? admin.feed?.jobs) : previewBase ? preview.feed?.jobs : [];
  const frameKey = mode === "id" ? "id" : finding ? `find:${mode}` : mode === "admin" ? (focus ? `focus:${focus.key}` : "admin") : mode === "tradesman" ? `t:${tradesman?.id ?? "none"}` : `c:${token ?? "none"}`;

  const switchMode = (next: Mode) => {
    setFocus(null);
    setMode(next);
    setPicking(false);
    setFinding(false);
    setPersonKey(null);
    setHoveredPerson(null);
  };

  /* ------------------------------- finding somebody ------------------------------- */

  const people = useMemo(() => peopleFrom(tradesmen, adminJobs), [tradesmen, adminJobs]);
  const found = useMemo(() => (finding ? matchPeople(people, filter) : []), [finding, people, filter]);
  const facets = useMemo(() => facetsOf(people, filter), [people, filter]);

  const closeFinder = () => {
    setFinding(false);
    setPersonKey(null);
    setHoveredPerson(null);
    stage.current?.sheet(false);
  };
  /** The "see it as" box: opens the finder on whichever kind of person this setting is about, starting from everybody. */
  const toggleFinder = () => {
    if (finding) {
      closeFinder();
      return;
    }
    setFilter({ query: "", kinds: [mode === "customer" ? "customer" : "tradesman"], towns: [], trades: [] });
    setPersonKey(null);
    setFinding(true);
    stage.current?.close();
    stage.current?.sheet(true);
  };
  // Escape puts away whoever is picked out on the map first, and the finder on the next press.
  useEscape(finding && !personKey, closeFinder);

  const previewCustomer = async (job: AdminJob) => {
    if (job.linkToken) {
      setAsToken(job.linkToken);
      return;
    }
    try {
      const made = await api<{ token: string }>(`/api/admin/jobs/${job.id}/tracking-link`, { method: "POST", body: {} });
      await admin.refresh();
      setAsToken(made.token);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  /** Somebody chosen in the finder, from its list or from their pin: the app is shown as them. */
  const choosePerson = (person: Person) => {
    closeFinder();
    if (person.kind === "tradesman") {
      setAsTradesman(person.id);
      setMode("tradesman");
      return;
    }
    const job = adminJobs.find((j) => j.id === person.id);
    if (job) void previewCustomer(job);
    setMode("customer");
  };

  /* ---------------------------------- ID checks ---------------------------------- */

  const checks = idQuery.data?.checks;
  const idWaiting = activityQuery.data?.idChecksWaiting ?? 0;
  // Somebody new waiting for a tick, or one fewer, changes what the tradesmen's cards and the list of IDs say.
  // Both are fetched again there and then, rather than left to come round in their own time.
  const lastWaiting = useRef(idWaiting);
  const refreshTradesmen = tradesmenQuery.mutate;
  const refreshChecks = idQuery.mutate;
  useEffect(() => {
    if (lastWaiting.current === idWaiting) return;
    lastWaiting.current = idWaiting;
    void refreshTradesmen();
    void refreshChecks();
  }, [idWaiting, refreshTradesmen, refreshChecks]);
  const checksShown = useMemo(() => searchChecks(checks, idSearch), [checks, idSearch]);
  const openReview = (id: string, start: ReviewStart = "look") => setReview({ id, start });

  // The pins, when it is people the map is showing: whoever the finder has found, or whoever has an ID on its way.
  const mapPeople = useMemo<MapPerson[]>(() => {
    if (mode === "id") {
      return checksShown.flatMap((check) =>
        check.lat !== null && check.lng !== null
          ? [{ key: check.tradesmanId, lat: check.lat, lng: check.lng, name: whoOf(check), label: `${whoOf(check)}: ${ID_STAGES[check.stage].label}`, photoUrl: check.photoUrl, color: ID_STAGES[check.stage].color, mark: ID_MARK[check.stage], faded: check.stage === "verified" }]
          : [],
      );
    }
    return found.flatMap((person) =>
      person.lat !== null && person.lng !== null
        ? [
            {
              key: person.key,
              lat: person.lat,
              lng: person.lng,
              name: person.name,
              label: [person.name, person.town].filter(Boolean).join(", "),
              photoUrl: person.photoUrl,
              color: KIND_COLOR[person.kind],
              mark: person.kind === "tradesman" ? <HardHat className="size-[11px]" strokeWidth={2.6} /> : <UserRound className="size-[11px]" strokeWidth={2.6} />,
              faded: !person.active,
            },
          ]
        : [],
    );
  }, [mode, checksShown, found]);

  const signOut = async () => {
    await api("/api/admin/logout", { method: "POST", body: {} }).catch(() => undefined);
    router.replace("/admin");
    router.refresh();
  };

  const clearDemo = async () => {
    setClearingDemo(true);
    try {
      await api("/api/admin/demo", { method: "DELETE" });
      await refreshAll();
      toast.success("Demo data removed. The map is yours.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setClearingDemo(false);
      setConfirmDemo(false);
    }
  };

  /* --------------------------------- top bar --------------------------------- */

  const events = activityQuery.data?.events ?? [];
  const codesWaiting = activityQuery.data?.codesToPassOn ?? 0;
  const [seenEvent, setSeenEvent] = useState<number | null>(null);
  useEffect(() => {
    const stored = Number(window.localStorage.getItem("sf:seen-event") ?? 0);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading localStorage has to wait for the browser
    setSeenEvent(Number.isFinite(stored) ? stored : 0);
  }, []);
  const unread = seenEvent === null ? 0 : events.filter((e) => e.id > seenEvent).length;
  const markSeen = () => {
    const latest = events[0]?.id;
    if (!latest) return;
    setSeenEvent(latest);
    window.localStorage.setItem("sf:seen-event", String(latest));
  };

  // Somebody is making an account and can't finish until the admin sends them a code. It is the one thing
  // here that keeps a person waiting, so it is shown at every width: in the top bar where there is room,
  // and beside the view switch on a phone, where the top bar is already full.
  const codesMarker = (inBar: boolean) =>
    codesWaiting > 0 ? (
      <Tooltip label={codesWaiting === 1 ? "Somebody is waiting for a sign-up code from you" : `${codesWaiting} people are waiting for a sign-up code from you`}>
        <button
          type="button"
          onClick={() => setDrawer("accounts")}
          data-testid="codes-waiting"
          className={cn(
            "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-amber-100 px-2.5 text-[13px] font-semibold text-amber-950 ring-1 ring-inset ring-amber-300 hover:bg-amber-200",
            !inBar && "shadow-sm",
          )}
        >
          <KeyRound className="size-4" />
          <span className="tabular-nums">{codesWaiting}</span>
          <span className={inBar ? "hidden min-[1500px]:inline" : undefined}>{inBar ? "waiting for a code" : "waiting"}</span>
        </button>
      </Tooltip>
    ) : null;

  const viewSwitch = (wide: boolean) => (
    <Segmented<View>
      label={mode === "id" ? "Show the ID checks as" : "Show the jobs as"}
      value={view}
      onChange={changeView}
      size={wide ? "sm" : "md"}
      className={wide ? "glass flex w-full !bg-white/96" : "inline-flex"}
      options={[
        { value: "map", label: <ViewLabel testId="view-map" icon={<MapIcon className="size-3.5" />} text="Map" wide={wide} /> },
        { value: "board", label: <ViewLabel testId="view-board" icon={<Kanban className="size-3.5" />} text="Board" wide={wide} /> },
        { value: "sheet", label: <ViewLabel testId="view-sheet" icon={<Table2 className="size-3.5" />} text="Sheet" wide={wide} /> },
      ]}
    />
  );

  // The box that says who the app is being shown as. Pressing it opens the finder, where they can be searched for.
  const whoPicker =
    mode === "tradesman" || mode === "customer" ? (
      <button
        type="button"
        data-testid="preview-who"
        aria-expanded={finding}
        aria-label={`${mode === "tradesman" ? "Seeing it as a tradesman" : "Seeing it as a customer"}. Choose who`}
        onClick={toggleFinder}
        className="flex h-9 min-w-0 max-w-[220px] items-center gap-1.5 rounded-full bg-zinc-900 pl-3 pr-2.5 text-[13px] font-medium text-white"
      >
        {mode === "tradesman" ? <HardHat className="size-3.5 shrink-0 text-brand-400" /> : <UserRound className="size-3.5 shrink-0 text-brand-400" />}
        <span className="truncate">
          {mode === "tradesman" ? (tradesman ? tradesman.businessName || tradesman.name : "No tradesmen yet") : customerJob ? customerJob.customer.name || customerJob.ref : "No customers yet"}
        </span>
        <ChevronDown className={cn("size-3.5 shrink-0 opacity-70 transition-transform duration-200", finding && "rotate-180")} />
      </button>
    ) : null;

  const topBar = (
    <>
      {/* On a phone the pill needs the whole bar; the logo is the first thing to go. */}
      <span className="hidden shrink-0 md:block 2xl:hidden">
        <Logo compact />
      </span>
      <span className="hidden shrink-0 2xl:block">
        <Logo />
      </span>

      <Segmented<Mode>
        label="View the map as"
        value={mode}
        onChange={switchMode}
        size="md"
        className="flex min-w-0 flex-1 sm:ml-1 sm:inline-flex sm:flex-none xl:ml-3"
        // Four settings have to share a phone's width with two buttons, so there they are set closer and say less.
        itemClassName="px-2 text-[12.5px] min-[400px]:px-2.5 sm:px-3.5 sm:text-[13px]"
        options={[
          { value: "admin", label: <span data-testid="mode-admin">Admin</span>, icon: <ShieldCheck className="hidden size-3.5 xl:block" /> },
          {
            value: "tradesman",
            label: (
              <span data-testid="mode-tradesman">
                <span className="sm:hidden">Trade</span>
                <span className="hidden sm:inline">Tradesman</span>
              </span>
            ),
            icon: <HardHat className="hidden size-3.5 xl:block" />,
          },
          { value: "customer", label: <span data-testid="mode-customer">Customer</span>, icon: <UserRound className="hidden size-3.5 xl:block" /> },
          {
            value: "id",
            label: (
              <span data-testid="mode-id" className="inline-flex items-center gap-1.5" title="IDs to check">
                <span className="sm:hidden">ID</span>
                <span className="hidden sm:inline">ID checks</span>
                {/* How many people have sent both pictures and are waiting for a tick. */}
                {idWaiting > 0 && (
                  <span
                    className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-amber-500 px-1 text-[10.5px] font-semibold tabular-nums leading-none text-white"
                    data-testid="id-count"
                    aria-label={`${idWaiting} waiting`}
                  >
                    {idWaiting}
                  </span>
                )}
              </span>
            ),
            icon: <IdCard className="hidden size-3.5 xl:block" />,
          },
        ]}
      />
      {isDesktop && <span className="min-w-0">{whoPicker}</span>}
      {(mode === "admin" || mode === "id") && (!hydrated || roomy) && <span className={hydrated ? undefined : "hidden lg:block"}>{viewSwitch(false)}</span>}

      <span className="ml-auto flex items-center gap-1 lg:gap-1.5">
        {mode === "admin" && <OperationsPanel />}
        <Inbox role="admin" base="/api/admin" />
        {hydrated && roomy && codesMarker(true)}
        <Menu
          label="Activity"
          trigger={
            <button
              type="button"
              aria-label={unread ? `Activity, ${unread} new` : "Activity"}
              data-testid="activity"
              onClick={markSeen}
              className="relative hidden size-9 place-items-center rounded-xl text-zinc-600 hover:bg-zinc-900/5 hover:text-zinc-900 sm:grid"
            >
              <Bell className="size-[18px]" />
              {unread > 0 && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-brand-500 ring-2 ring-white" />}
            </button>
          }
        >
          {events.length === 0 && <p className="px-2.5 py-3 text-[13px] text-zinc-500">Nothing has happened yet.</p>}
          {events.slice(0, 14).map((event) => (
            <MenuItem
              key={event.id}
              hint={timeAgo(event.createdAt, now)}
              // A line about a job goes to the job. One about somebody's ID goes to the list of them.
              disabled={event.type.startsWith("tradesman.id_") ? false : !event.jobId || !adminJobs.some((j) => j.id === event.jobId)}
              onSelect={() => {
                if (event.type.startsWith("tradesman.id_")) {
                  switchMode("id");
                  return;
                }
                if (!event.jobId) return;
                switchMode("admin");
                // On the board or the sheet the job's window opens over it; on the map its pin is found first.
                if (view === "map") requestAnimationFrame(() => stage.current?.select(event.jobId));
                else stage.current?.open(event.jobId);
              }}
            >
              <span className="whitespace-normal leading-snug">{event.summary}</span>
            </MenuItem>
          ))}
        </Menu>

        <Tooltip label="Customer links, tradesmen, customers, invoices and accounts">
          <Button variant="ghost" size="md" onClick={() => setDrawer("links")} data-testid="open-links" className="hidden h-9 px-3 sm:inline-flex">
            <Link2 className="size-4" />
            <span className="hidden xl:inline">Links &amp; tradesmen</span>
          </Button>
        </Tooltip>

        <Button variant="brand" size="md" onClick={() => setEditor({ kind: "create" })} data-testid="add-job" className="h-9 px-2.5 sm:px-3.5">
          <Plus className="size-4" />
          <span className="hidden sm:inline">Add job</span>
        </Button>

        <Menu
          trigger={
            <button
              type="button"
              aria-label="More"
              data-testid="admin-menu"
              className="grid size-9 place-items-center rounded-xl text-zinc-600 hover:bg-zinc-900/5 hover:text-zinc-900"
            >
              <MoreHorizontal className="size-[18px]" />
            </button>
          }
        >
          <MenuItem icon={<Link2 className="size-4" />} onSelect={() => setDrawer("links")}>
            Customer links
          </MenuItem>
          <MenuItem icon={<HardHat className="size-4" />} onSelect={() => setDrawer("tradesmen")}>
            Tradesmen
          </MenuItem>
          <MenuItem icon={<ContactRound className="size-4" />} onSelect={() => setDrawer("customers")} testId="menu-customers">
            Customers
          </MenuItem>
          <MenuItem icon={<ReceiptText className="size-4" />} onSelect={() => setDrawer("invoices")} testId="menu-invoices">
            Invoices
          </MenuItem>
          <MenuItem
            icon={<CircleUserRound className="size-4" />}
            hint={codesWaiting > 0 ? (codesWaiting === 1 ? "1 person is waiting for a code" : `${codesWaiting} people are waiting for a code`) : undefined}
            onSelect={() => setDrawer("accounts")}
            testId="menu-accounts"
          >
            Accounts
          </MenuItem>
          <MenuItem
            icon={<IdCard className="size-4" />}
            hint={idWaiting > 0 ? (idWaiting === 1 ? "1 person has sent their ID" : `${idWaiting} people have sent their ID`) : "Passports and licences to look at"}
            onSelect={() => switchMode("id")}
            testId="menu-id-checks"
          >
            ID checks
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Percent className="size-4" />} hint="What goes on top of a tradesman's price" onSelect={() => setMarginOpen(true)} testId="menu-margin">
            Usual margin · {formatPercent(marginPercent)}
          </MenuItem>
          <MenuItem icon={<CalendarClock className="size-4" />} hint="Days to pay, and what paying late costs" onSelect={() => setPayTermsOpen(true)} testId="menu-pay-terms">
            Payment terms
          </MenuItem>
          <MenuItem
            icon={<Plug className="size-4" />}
            hint="What sends the codes, looks up reviews and takes card payments"
            onSelect={() => setConnectionsOpen(true)}
            testId="menu-connections"
          >
            Connections
          </MenuItem>
          <MenuItem icon={<KeyRound className="size-4" />} hint="Let your developers and tools add jobs" onSelect={() => setApiKeysOpen(true)} testId="menu-api-keys">
            API keys
          </MenuItem>
          {activityQuery.data?.hasDemoData && (
            <>
              <MenuSeparator />
              <MenuItem icon={<Trash2 className="size-4" />} hint="Clears the example jobs, tradesmen and links" onSelect={() => setConfirmDemo(true)} testId="remove-demo">
                Remove demo data
              </MenuItem>
            </>
          )}
          <MenuSeparator />
          <MenuItem icon={<LogOut className="size-4" />} onSelect={() => void signOut()} testId="sign-out">
            Sign out
          </MenuItem>
        </Menu>
      </span>
    </>
  );

  const previewUrl = mode === "tradesman" && tradesman ? `/t/${tradesman.urlKey}` : mode === "customer" && token ? `/c/${token}` : null;
  const banner =
    mode === "admin" || mode === "id" ? (
      // On a phone the top bar is full, so the view switch gets the strip underneath it, sharing it with the
      // marker for anybody waiting on a code.
      hydrated && !roomy ? (
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">{viewSwitch(true)}</div>
          {mode === "admin" && codesMarker(false)}
        </div>
      ) : undefined
    ) : finding ? (
      <div className="glass flex h-9 items-center gap-2 rounded-xl !bg-zinc-900/90 px-3 text-[12.5px] text-white" data-testid="finding-banner">
        <Search className="size-3.5 shrink-0 text-brand-400" />
        <span className="min-w-0 truncate">
          <span className="lg:hidden">Choose who</span>
          <span className="hidden lg:inline">Looking for a {mode === "customer" ? "customer" : "tradesman"}. Search, tick a town, or press a pin, then pick one to see what they see.</span>
        </span>
        {!isDesktop && <span className="-mr-2 ml-auto flex min-w-0 items-center">{whoPicker}</span>}
        <button type="button" onClick={closeFinder} className="ml-auto hidden shrink-0 font-medium text-brand-300 underline-offset-2 hover:underline lg:block">
          Done
        </button>
      </div>
    ) : (
      <div className="glass flex h-9 items-center gap-2 rounded-xl !bg-zinc-900/90 px-3 text-[12.5px] text-white" data-testid="preview-banner">
        <Eye className="size-3.5 shrink-0 text-brand-400" />
        {mode === "tradesman" && tradesman && (
          <button type="button" onClick={() => setProfileFor(tradesman.id)} className="shrink-0 font-medium text-brand-300 underline-offset-2 hover:underline" data-testid="preview-profile">
            Checks
          </button>
        )}
        <span className="hidden min-w-0 truncate lg:block">
          {mode === "tradesman"
            ? tradesman
              ? `This is exactly what ${firstName(tradesman.name)} sees: rough locations, no customer details.`
              : "Add a tradesman to see their view."
            : customerJob
              ? `This is exactly what ${customerJob.customer.name ? firstName(customerJob.customer.name) : "this customer"} sees: only their own job, and prices with your margin already in them.`
              : "Add a job to see a customer's view."}
        </span>
        <span className="shrink-0 lg:hidden">Seeing it as</span>
        {!isDesktop && <span className="-mr-2 ml-auto flex min-w-0 items-center">{whoPicker}</span>}
        {previewUrl && (
          <a href={previewUrl} target="_blank" rel="noreferrer" className="ml-auto hidden shrink-0 items-center gap-1 font-medium text-brand-300 underline-offset-2 hover:underline lg:flex">
            Open their link
            <ExternalLink className="size-3" />
          </a>
        )}
      </div>
    );

  /* ------------------------------ location picking ------------------------------ */

  const onPick = picking
    ? async (point: { lng: number; lat: number }) => {
        setPicked({ ...point, place: null, loading: true });
        try {
          const found = await api<{ place: PickedPlace["place"] }>(`/api/admin/geo?lat=${point.lat}&lng=${point.lng}`);
          setPicked({ ...point, place: found.place, loading: false });
        } catch {
          setPicked({ ...point, place: null, loading: false });
        }
      }
    : null;

  const mapNotice = picking ? (
    <div className="glass pointer-events-auto flex max-w-full items-center gap-3 rounded-2xl !bg-zinc-900/92 py-2 pl-4 pr-2 text-white" data-testid="pick-notice">
      <MapPinPlus className="size-4 shrink-0 text-brand-400" />
      <span className="min-w-0 text-[13.5px]">
        {picked ? (picked.loading ? "Finding that spot…" : picked.place ? `${picked.place.areaLabel} · ${picked.place.postcode}` : "Pin placed. No postcode found nearby.") : "Click the map where the job is. Zoom in for accuracy."}
      </span>
      <span className="flex shrink-0 gap-1.5">
        {picked && !picked.loading && (
          <Button variant="brand" size="sm" onClick={() => setPicking(false)} data-testid="pick-confirm">
            Use this spot
          </Button>
        )}
        <button
          type="button"
          aria-label="Cancel"
          onClick={() => {
            setPicking(false);
            setPicked(null);
          }}
          className="grid size-8 place-items-center rounded-lg text-white/70 hover:bg-white/10 hover:text-white"
        >
          <X className="size-4" />
        </button>
      </span>
    </div>
  ) : undefined;

  const focusNote =
    focus && mode === "admin" ? (
      <div className="glass pointer-events-auto flex h-11 w-fit max-w-full items-center gap-3 rounded-2xl !bg-zinc-900/92 pl-3.5 pr-1.5 text-[13.5px] text-white" data-testid="focus-note">
        <span className="min-w-0 truncate">{focus.title}</span>
        <button type="button" onClick={() => setFocus(null)} className="h-8 shrink-0 rounded-xl bg-white/15 px-2.5 font-medium hover:bg-white/25">
          Back to all jobs
        </button>
      </div>
    ) : undefined;

  /* ------------------------------ board and sheet ------------------------------ */

  const cover =
    mode === "admin" && view !== "map"
      ? {
          key: view,
          node:
            view === "board" ? (
              <Board jobs={admin.feed?.jobs} now={now} stageFor={mover.stageFor} moving={mover.moving} onMove={mover.move} onOpen={(id) => stage.current?.open(id)} />
            ) : (
              <Sheet jobs={admin.feed?.jobs} stageFor={mover.stageFor} moving={mover.moving} onMove={mover.move} onOpen={(id) => stage.current?.open(id)} refresh={refreshAll} />
            ),
        }
      : mode === "id" && view !== "map"
        ? { key: `id-${view}`, node: view === "board" ? <IdBoard checks={checks} now={now} onReview={openReview} /> : <IdSheet checks={checks} now={now} onReview={openReview} /> }
        : null;

  /* ------------------------------ the list beside the map ------------------------------ */

  // What stands where the job list usually is: the list of IDs, the finder, or a customer's own tracker.
  const panel =
    mode === "id"
      ? () => (
          <IdPanel
            checks={checks}
            query={idSearch}
            onQuery={setIdSearch}
            now={now}
            selectedId={personKey}
            hoveredId={hoveredPerson}
            onHover={setHoveredPerson}
            onSelect={(id) => {
              setPersonKey(id);
              // On a phone the list is in front of the map: let it down so the pin can be seen.
              if (id) stage.current?.sheet(false);
            }}
            onReview={openReview}
          />
        )
      : finding
        ? () => (
            <PeopleFinder
              title={mode === "customer" ? "Find a customer" : "Find a tradesman"}
              filter={filter}
              onFilter={(next) => {
                setFilter(next);
                setPersonKey(null);
              }}
              results={found}
              facets={facets}
              currentKey={mode === "tradesman" ? (tradesman ? `t:${tradesman.id}` : null) : customerJob ? `c:${customerJob.id}` : null}
              hoveredKey={hoveredPerson}
              onHover={setHoveredPerson}
              onChoose={choosePerson}
              onClose={closeFinder}
              loading={tradesmenQuery.data === undefined || admin.feed === undefined}
              autoFocus={isDesktop}
              roomy={isDesktop}
              // Whoever couldn't be found can be added from here: a tradesman, or a job for a customer who rang.
              footer={
                mode === "customer" ? (
                  <Button variant="secondary" size="sm" className="h-9 w-full" onClick={() => setEditor({ kind: "create" })}>
                    <Plus className="size-4" />
                    Add a job for a customer
                  </Button>
                ) : (
                  <Button variant="secondary" size="sm" className="h-9 w-full" onClick={() => setDrawer("tradesmen")}>
                    <Plus className="size-4" />
                    Add a tradesman
                  </Button>
                )
              }
            />
          )
        : mode === "customer"
          ? ({ job, open }: { job: JobDTO | undefined; open: (id: string) => void }) => <TrackerPanel job={job?.role === "customer" ? job : undefined} onOpen={open} acceptUrl={`/api/c/${token}/accept`} refresh={refreshAll} preview />
          : undefined;

  const personCard = (key: string) => {
    if (mode === "id") {
      const check = checks?.find((c) => c.tradesmanId === key);
      return check ? <IdMapCard check={check} now={now} onReview={openReview} onProfile={() => setProfileFor(check.tradesmanId)} /> : null;
    }
    const person = found.find((p) => p.key === key);
    return person ? <PersonCard person={person} onChoose={() => choosePerson(person)} onProfile={person.kind === "tradesman" ? () => setProfileFor(person.id) : undefined} /> : null;
  };

  /* ---------------------------------- render ---------------------------------- */

  return (
    <>
      <MapStage
        ref={stage}
        jobs={jobs}
        now={now}
        failed={Boolean(mode === "id" || finding ? false : mode === "admin" ? admin.error : preview.error)}
        frameKey={frameKey}
        topBar={topBar}
        banner={banner}
        tabs={mode === "id" || finding ? NO_TABS : mode === "admin" ? (focus ? FOCUS_TABS : ADMIN_TABS) : mode === "tradesman" ? TRADE_TABS : CUSTOMER_TABS}
        listTitle={mode === "id" ? "ID checks" : finding ? (mode === "customer" ? "Find a customer" : "Find a tradesman") : mode === "customer" ? "Your job" : focus && mode === "admin" ? "These jobs" : "Jobs"}
        myTrades={mode === "tradesman" && !finding ? tradesman?.trades : undefined}
        // Looking as a tradesman is kept apart from the admin's own choice.
        rememberAs={mode === "tradesman" ? `preview:${tradesman?.id ?? "none"}` : mode}
        showLocate={mode === "tradesman" && !finding}
        searchText={adminSearch}
        onPick={onPick}
        draftPin={picking && picked ? picked : null}
        mapNotice={mapNotice}
        listNote={focusNote}
        cover={cover}
        chips={mode !== "id" && !finding}
        panel={panel}
        framePoints={peopleOnMap ? mapPeople : undefined}
        mapLayer={
          peopleOnMap
            ? ({ insets }) => <PeopleLayer people={mapPeople} selectedKey={personKey} hoveredKey={hoveredPerson} onSelect={setPersonKey} onHover={setHoveredPerson} insets={insets} card={personCard} />
            : undefined
        }
        bulk={mode === "admin" && !finding ? (chosen, onDone) => <BulkBar jobs={chosen.filter((job) => job.role === "admin")} refresh={refreshAll} onDone={onDone} /> : undefined}
        jobAction={mode === "admin" ? (job) => <AlertButton onPress={() => setTextingAbout(job.id)} /> : undefined}
        detail={(job, close) => {
          if (job.role === "admin") {
            return {
              top: <AlertButton onPress={() => setTextingAbout(job.id)} className="w-full" />,
              body: (
                <AdminJobSection
                  job={job}
                  tradesmen={tradesmen}
                  marginPercent={marginPercent}
                  now={now}
                  refresh={refreshAll}
                  onClose={close}
                  onEdit={() => setEditor({ kind: "edit", job })}
                  onMove={mover.move}
                  onShowOnMap={view === "map" ? undefined : () => showOnMap(job.id)}
                  onOpenTradesmen={() => setDrawer("tradesmen")}
                  onProfile={setProfileFor}
                />
              ),
            };
          }
          if (job.role === "tradesman") {
            return { body: <TradeJobSection job={job} api={`/api/t/${tradesman?.urlKey}`} now={now} refresh={refreshAll} onBehalf={tradesman ? tradesman.businessName || tradesman.name : undefined} /> };
          }
          // The customer's own window, buttons and all: pressing one here is done for them and written down as done by you.
          return { body: <CustomerJobSection job={job} acceptUrl={`/api/c/${token}/accept`} refresh={refreshAll} preview />, footer: job.options.length > 0 ? <PricesFooter job={job} /> : undefined };
        }}
      />

      <TextTradesDialog job={admin.feed?.jobs.find((j) => j.id === textingAbout) ?? null} onClose={() => setTextingAbout(null)} />
      <MarginDialog open={marginOpen} marginPercent={marginPercent} onClose={() => setMarginOpen(false)} onSaved={refreshAll} />
      <ConnectionsDialog open={connectionsOpen} onClose={() => setConnectionsOpen(false)} />
      <ApiKeysDialog open={apiKeysOpen} onClose={() => setApiKeysOpen(false)} />
      <PayTermsDialog open={payTermsOpen} terms={admin.feed?.payTerms ?? DEFAULT_PAY_TERMS} onClose={() => setPayTermsOpen(false)} onSaved={refreshAll} />

      <LinksDrawer
        open={drawer !== null}
        tab={drawer ?? "links"}
        onTabChange={setDrawer}
        onClose={() => setDrawer(null)}
        tradesmen={tradesmen}
        jobs={adminJobs}
        now={now}
        usualMargin={marginPercent}
        refresh={refreshAll}
        onShowJobs={(title, ids) => {
          setDrawer(null);
          switchMode("admin");
          changeView("map");
          setFocus({ title, ids, key: Date.now() });
        }}
        onViewJob={(jobId) => {
          setDrawer(null);
          showOnMap(jobId);
        }}
        onOpenJob={(jobId) => {
          setDrawer(null);
          switchMode("admin");
          // The map starts clean when whose jobs it shows changes, so the window is opened after that.
          requestAnimationFrame(() => stage.current?.open(jobId));
        }}
        onPreviewTradesman={(id) => {
          setDrawer(null);
          setAsTradesman(id);
          switchMode("tradesman");
        }}
        onReviewId={openReview}
      />

      <ProfileDialog tradesman={tradesmen.find((t) => t.id === profileFor) ?? null} onClose={() => setProfileFor(null)} refresh={refreshAll} onReviewId={openReview} />

      <IdReview
        tradesmanId={review?.id ?? null}
        tradesman={tradesmen.find((t) => t.id === review?.id) ?? null}
        refresh={refreshAll}
        start={review?.start}
        onClose={() => setReview(null)}
        onDecided={async () => {
          await refreshAll();
          // Their profile may be open underneath, with the old state of the tick on it.
          await mutateAll((key) => typeof key === "string" && key.endsWith("/profile"));
        }}
      />

      <JobEditor
        target={editor}
        hidden={picking}
        picked={picked}
        onPickOnMap={(current) => {
          stage.current?.close();
          setPicked(current ? { ...current, place: null, loading: false } : null);
          setPicking(true);
          if (current) stage.current?.map?.flyTo(current.lng, current.lat, 14);
        }}
        onClose={() => {
          setEditor(null);
          setPicking(false);
          setPicked(null);
        }}
        onSaved={async (jobId) => {
          setEditor(null);
          setPicking(false);
          setPicked(null);
          await refreshAll();
          switchMode("admin");
          if (view === "map") requestAnimationFrame(() => stage.current?.select(jobId));
          else stage.current?.open(jobId);
        }}
      />

      {mover.dialogs}

      <ConfirmDialog
        open={confirmDemo}
        onOpenChange={setConfirmDemo}
        title="Remove the demo data?"
        body="The six example jobs, five example tradesmen and four example links are deleted. Anything you've added yourself stays exactly as it is."
        confirmLabel="Remove demo data"
        loading={clearingDemo}
        onConfirm={() => void clearDemo()}
      />
    </>
  );
}

/** One option of the Map / Board / Sheet switch. The word is always there for screen readers, and shown when there's room. */
function ViewLabel({ testId, icon, text, wide }: { testId: string; icon: ReactNode; text: string; wide: boolean }) {
  return (
    <span data-testid={testId} className="inline-flex items-center gap-1.5">
      {icon}
      <span className={wide ? undefined : "sr-only xl:not-sr-only"}>{text}</span>
    </span>
  );
}
