import { resetLimits } from "@/server/guard";
import { beforeEach, describe, expect, it } from "vitest";
import { canSearch, companyNumber, facebookHandle, fetchOne, find, LookupFailed, LOOKUPS_A_DAY, typedChoice, typedName, type Fetcher } from "@/server/lookups";

// Lookups are counted against a daily ceiling, so each test starts from nought.
beforeEach(() => resetLimits());

/** A stand-in for the three services: answers each address from a table, and keeps what it was asked. */
function wire(answers: Record<string, unknown>, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher: Fetcher = async (url, init = {}) => {
    calls.push({ url, init });
    const hit = Object.keys(answers).find((part) => url.includes(part));
    if (!hit) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify(answers[hit]), { status });
  };
  return { calls, fetcher };
}
const header = (init: RequestInit, name: string) => (init.headers as Record<string, string>)[name];

const PLACE = {
  id: "ChIJabc123DEF456ghi",
  displayName: { text: "Hartley Plumbing" },
  formattedAddress: "12 Mill Yard, Manchester M21 9FU, UK",
  rating: 4.8,
  userRatingCount: 127,
  googleMapsUri: "https://maps.google.com/?cid=123",
  location: { latitude: 53.4383694, longitude: -2.2877061 },
  addressComponents: [
    { longText: "12", types: ["street_number"] },
    { longText: "Chorlton-cum-Hardy", types: ["sublocality", "political"] },
    { longText: "Manchester", types: ["postal_town"] },
    { longText: "Greater Manchester", types: ["administrative_area_level_2", "political"] },
  ],
};
const COMPANY = { company_number: "09876543", title: "HARTLEY PLUMBING LTD", company_status: "active", date_of_creation: "2016-03-14", address_snippet: "12 Mill Yard, Manchester, M21 9FU" };
const PAGE = { id: "100064000000001", name: "Hartley Plumbing", link: "https://www.facebook.com/hartleyplumbing", overall_star_rating: 4.9, rating_count: 61, location: { city: "Manchester", country: "United Kingdom" } };

describe("company numbers", () => {
  it("are tidied into the eight characters Companies House uses", () => {
    expect(companyNumber("9876543")).toBe("09876543");
    expect(companyNumber(" 0987 6543 ")).toBe("09876543");
    expect(companyNumber("sc123456")).toBe("SC123456");
    expect(companyNumber("OC301234")).toBe("OC301234");
    for (const no of ["Hartley Plumbing", "123456789", "S1234567", "", "12 34 AB"]) expect(companyNumber(no), no).toBeNull();
  });
});

describe("a Facebook page's address", () => {
  it("is read down to the name the page goes by", () => {
    expect(facebookHandle("https://www.facebook.com/hartleyplumbing")).toBe("hartleyplumbing");
    expect(facebookHandle("facebook.com/hartleyplumbing/")).toBe("hartleyplumbing");
    expect(facebookHandle("https://m.facebook.com/Hartley.Plumbing/reviews?ref=page")).toBe("Hartley.Plumbing");
    expect(facebookHandle("fb.com/hartleyplumbing")).toBe("hartleyplumbing");
    expect(facebookHandle("https://www.facebook.com/profile.php?id=100064000000001")).toBe("100064000000001");
    expect(facebookHandle("https://www.facebook.com/people/Hartley-Plumbing/100064000000001/")).toBe("100064000000001");
    expect(facebookHandle("hartleyplumbing")).toBe("hartleyplumbing");
  });

  it("is turned away when it isn't a page's address at all", () => {
    for (const no of ["https://www.facebook.com/share/abc123", "https://www.facebook.com/login", "https://evil.example/facebook.com/x", "https://www.instagram.com/hartley", "a b", "javascript:alert(1)", "12"]) {
      expect(facebookHandle(no), no).toBeNull();
    }
  });
});

describe("with no service connected", () => {
  it("nothing can be searched, so what was typed is offered back as the one choice, with no figures", async () => {
    const { calls, fetcher } = wire({});
    for (const kind of ["google", "facebook", "company"] as const) expect(canSearch(kind, {})).toBe(false);
    expect(await find("company", "9876543", {}, fetcher)).toEqual([expect.objectContaining({ id: "09876543", typed: true, rating: null, reviewCount: null, foundedOn: null, url: "https://find-and-update.company-information.service.gov.uk/company/09876543" })]);
    expect(await find("facebook", "https://www.facebook.com/hartleyplumbing", {}, fetcher)).toEqual([expect.objectContaining({ id: "hartleyplumbing", typed: true, url: "https://www.facebook.com/hartleyplumbing" })]);
    expect(await find("google", "https://maps.app.goo.gl/AbCdEf123", {}, fetcher)).toEqual([expect.objectContaining({ typed: true, url: "https://maps.app.goo.gl/AbCdEf123" })]);
    // A name is kept as a name, with nowhere to go yet: nobody has to know their own link or number, and the admin finds it.
    expect(await find("google", "Hartley Plumbing Manchester", {}, fetcher)).toEqual([expect.objectContaining({ id: "", name: "Hartley Plumbing Manchester", url: "", typed: true, rating: null, reviewCount: null })]);
    expect(await find("company", "  Hartley   Plumbing Ltd ", {}, fetcher)).toEqual([expect.objectContaining({ id: "", name: "Hartley Plumbing Ltd", url: "", typed: true, foundedOn: null })]);
    // A single word could be the business's name as easily as its page's, so it is only taken as the page with an @ on it.
    expect(await find("facebook", "hartleyplumbing", {}, fetcher)).toEqual([expect.objectContaining({ id: "", name: "hartleyplumbing", url: "" })]);
    expect(await find("facebook", "@hartleyplumbing", {}, fetcher)).toEqual([expect.objectContaining({ id: "hartleyplumbing", url: "https://www.facebook.com/hartleyplumbing" })]);
    expect(await fetchOne("google", PLACE.id, {}, fetcher)).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("a pasted link has to be the real service's, not something dressed up as it", () => {
    for (const no of ["https://maps.app.goo.gl.evil.example/x", "http://maps.app.goo.gl/abc", "https://evil.example/?u=https://g.page/x", "javascript:alert(1)", "https://google.com.evil.example/maps/place/x"]) {
      expect(typedChoice("google", no), no).toBeNull();
    }
    for (const yes of ["https://maps.app.goo.gl/AbCdEf123", "https://g.page/r/CabcDEF/review", "https://www.google.com/maps/place/Hartley+Plumbing/@53.4,-2.2,17z", "https://www.google.co.uk/maps/place/Hartley"]) {
      expect(typedChoice("google", yes)?.url, yes).toBe(yes);
    }
  });

  it("a name is only ever plain words: nothing shaped like an address is filed as one", () => {
    for (const yes of ["Hartley Plumbing", "O'Neill & Sons (Preston) Ltd", "A1 Roofing", "Señor Tiles"]) expect(typedName(yes), yes).toBe(yes);
    expect(typedName("  Hartley\n\tPlumbing  ")).toBe("Hartley Plumbing");
    for (const no of ["", "a", "!!!", "https://example.com/x", "www.example.com", "javascript:alert(1)", "mailto:a@b.co", "facebook.com/share/abc", "Hartley <script>alert(1)</script>", "x".repeat(121)]) {
      expect(typedName(no), no).toBeNull();
    }
    // Wrong kind of link for the box it was pasted into: turned away, not kept as the business's name.
    expect(typedChoice("facebook", "https://www.instagram.com/hartley")).toBeNull();
    expect(typedChoice("facebook", "https://www.facebook.com/share/abc123")).toBeNull();
    expect(typedChoice("company", "https://find-and-update.company-information.service.gov.uk/company/09876543")).toBeNull();
  });
});

describe("searching Google", () => {
  const env = { GOOGLE_PLACES_API_KEY: "g-key" };

  it("asks for businesses in Britain by name, and for nothing it doesn't need", async () => {
    const { calls, fetcher } = wire({ "places:searchText": { places: [PLACE, { id: "ChIJother000000000", displayName: { text: "Hartley Heating" } }] } });
    const found = await find("google", "  Hartley Plumbing Manchester ", env, fetcher);
    expect(found).toEqual([
      // Where it is and which town that is in come back too: that is where its tradesman goes on the admin's map.
      { id: PLACE.id, name: "Hartley Plumbing", detail: "12 Mill Yard, Manchester M21 9FU, UK", url: "https://maps.google.com/?cid=123", status: "", rating: 4.8, reviewCount: 127, foundedOn: null, typed: false, lat: 53.438369, lng: -2.287706, town: "Manchester" },
      expect.objectContaining({ id: "ChIJother000000000", name: "Hartley Heating", rating: null, reviewCount: null, lat: null, lng: null, town: "" }),
    ]);
    expect(calls[0].url).toBe("https://places.googleapis.com/v1/places:searchText");
    expect(header(calls[0].init, "x-goog-api-key")).toBe("g-key");
    expect(header(calls[0].init, "x-goog-fieldmask")).toBe("places.id,places.displayName,places.formattedAddress,places.rating,places.userRatingCount,places.googleMapsUri,places.location,places.addressComponents");
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ textQuery: "Hartley Plumbing Manchester", regionCode: "GB", languageCode: "en-GB", pageSize: 6, includePureServiceAreaBusinesses: true });
  });

  it("reads a pasted share link for the name, through Google's own redirects only, and picks the same listing", async () => {
    const calls: string[] = [];
    const hops: Record<string, string> = {
      "https://share.google/k4Br2ulh5mucKbft6": "https://www.google.com/share.google?q=k4Br2ulh5mucKbft6",
      "https://www.google.com/share.google?q=k4Br2ulh5mucKbft6": "https://www.google.com/search?kgmid=/g/11nvs8_1d9&q=Heartwell+Painting+%26+Decorating",
    };
    const fetcher: Fetcher = async (url, init = {}) => {
      calls.push(url);
      if (hops[url]) return new Response("", { status: 302, headers: { location: hops[url] } });
      if (url.includes("places:searchText")) {
        expect(JSON.parse(init.body as string).textQuery).toBe("Heartwell Painting & Decorating");
        return Response.json({ places: [PLACE, { ...PLACE, id: "ChIJheartwell000001", displayName: { text: "Heartwell Painting & Decorating" } }] });
      }
      return new Response("", { status: 404 });
    };
    expect((await find("google", "https://share.google/k4Br2ulh5mucKbft6", env, fetcher)).map((f) => f.name)).toEqual(["Hartley Plumbing", "Heartwell Painting & Decorating"]);
    expect(calls).toHaveLength(3);
    // A Maps address with a cid is matched to that listing.
    const cid = await find("google", "https://maps.app.goo.gl/abc123", env, async (url) => (url.includes("goo.gl") ? new Response("", { status: 302, headers: { location: "https://www.google.com/maps/place/Hartley+Plumbing/@53.4,-2.2?cid=10838102819757501658" } }) : Response.json({ places: [{ ...PLACE, id: "ChIJsomeoneelse0001", googleMapsUri: "https://maps.google.com/?cid=999" }, { ...PLACE, googleMapsUri: "https://maps.google.com/?cid=10838102819757501658&g_mp=x" }] })));
    expect(cid.map((f) => f.id)).toEqual([PLACE.id]);
    // A redirect off Google is never followed.
    const away: string[] = [];
    expect(await find("google", "https://share.google/evil", env, async (url) => (away.push(url), new Response("", { status: 302, headers: { location: "https://evil.example/" } })))).toEqual([]);
    expect(away).toEqual(["https://share.google/evil"]);
  });

  it("reads one listing again by its id, which is how figures are taken: from Google, not from a browser", async () => {
    const { calls, fetcher } = wire({ [`/v1/places/${PLACE.id}`]: PLACE });
    expect(await fetchOne("google", PLACE.id, env, fetcher)).toMatchObject({ name: "Hartley Plumbing", rating: 4.8, reviewCount: 127 });
    expect(header(calls[0].init, "x-goog-fieldmask")).toBe("id,displayName,formattedAddress,rating,userRatingCount,googleMapsUri,location,addressComponents");
    // An id that isn't shaped like one never leaves the building.
    expect(await fetchOne("google", "../../admin", env, fetcher)).toBeNull();
    expect(await fetchOne("google", "x", env, fetcher)).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("drops figures that make no sense, and says so plainly when Google can't be reached", async () => {
    const odd = wire({ "places:searchText": { places: [{ ...PLACE, rating: 11, userRatingCount: -4, location: { latitude: 153.4, longitude: -2.2 }, addressComponents: "Manchester" }, { id: "<script>" }] } });
    // Half a position is no position, and a town is only taken from where Google says the town is.
    expect(await find("google", "Hartley", env, odd.fetcher)).toEqual([expect.objectContaining({ id: PLACE.id, rating: null, reviewCount: null, lat: null, lng: null, town: "" })]);
    await expect(find("google", "Hartley", env, wire({ "places:searchText": {} }, 403).fetcher)).rejects.toBeInstanceOf(LookupFailed);
    const dead: Fetcher = async () => {
      throw new Error("no route");
    };
    await expect(find("google", "Hartley", env, dead)).rejects.toBeInstanceOf(LookupFailed);
  });
});

describe("searching Companies House", () => {
  const env = { COMPANIES_HOUSE_API_KEY: "ch-key" };

  it("finds companies by name, with the day each was incorporated", async () => {
    const { calls, fetcher } = wire({ "/search/companies": { items: [COMPANY, { company_number: "SC123456", title: "HARTLEY (SCOTLAND) LIMITED", company_status: "dissolved", date_of_creation: "2001-01-01" }] } });
    expect(await find("company", "Hartley Plumbing", env, fetcher)).toEqual([
      { id: "09876543", name: "HARTLEY PLUMBING LTD", detail: "12 Mill Yard, Manchester, M21 9FU", url: "https://find-and-update.company-information.service.gov.uk/company/09876543", status: "active", rating: null, reviewCount: null, foundedOn: "2016-03-14", typed: false },
      expect.objectContaining({ id: "SC123456", status: "dissolved", foundedOn: "2001-01-01" }),
    ]);
    expect(calls[0].url).toBe("https://api.company-information.service.gov.uk/search/companies?q=Hartley%20Plumbing&items_per_page=6");
    expect(header(calls[0].init, "authorization")).toBe(`Basic ${Buffer.from("ch-key:").toString("base64")}`);
  });

  it("looks a number up as itself, since that is the one they mean", async () => {
    const { calls, fetcher } = wire({ "/company/09876543": { company_number: "09876543", company_name: "HARTLEY PLUMBING LTD", company_status: "active", date_of_creation: "2016-03-14", registered_office_address: { address_line_1: "12 Mill Yard", locality: "Manchester", postal_code: "M21 9FU" } } });
    expect(await find("company", "9876543", env, fetcher)).toEqual([expect.objectContaining({ id: "09876543", name: "HARTLEY PLUMBING LTD", detail: "12 Mill Yard, Manchester, M21 9FU", foundedOn: "2016-03-14" })]);
    expect(calls.map((c) => c.url)).toEqual(["https://api.company-information.service.gov.uk/company/09876543"]);
    expect(await fetchOne("company", "not a number", env, fetcher)).toBeNull();
  });
});

describe("searching Facebook", () => {
  const env = { FACEBOOK_APP_TOKEN: "app|secret" };

  it("finds pages by name with their stars, and a pasted address as that page", async () => {
    const byName = wire({ "/pages/search": { data: [PAGE] } });
    expect(await find("facebook", "Hartley Plumbing", env, byName.fetcher)).toEqual([{ id: PAGE.id, name: "Hartley Plumbing", detail: "Manchester, United Kingdom", url: PAGE.link, status: "", rating: 4.9, reviewCount: 61, foundedOn: null, typed: false, town: "Manchester" }]);
    expect(byName.calls[0].url).toContain("https://graph.facebook.com/v24.0/pages/search?q=Hartley%20Plumbing");
    const byLink = wire({ "/hartleyplumbing?": PAGE });
    expect(await find("facebook", "https://www.facebook.com/hartleyplumbing", env, byLink.fetcher)).toEqual([expect.objectContaining({ id: PAGE.id, rating: 4.9 })]);
    expect(byLink.calls).toHaveLength(1);
  });
});

describe("what a day of searching can cost", () => {
  it("stops asking a service once it has had its requests for the day, and leaves the others alone", async () => {
    const google = wire({ "places:searchText": { places: [] } });
    const env = { GOOGLE_PLACES_API_KEY: "g", COMPANIES_HOUSE_API_KEY: "c" };
    for (let i = 0; i < LOOKUPS_A_DAY; i++) await find("google", `plumber ${i}`, env, google.fetcher);
    await expect(find("google", "one more", env, google.fetcher)).rejects.toBeInstanceOf(LookupFailed);
    await expect(fetchOne("google", "ChIJabc123DEF456ghi", env, google.fetcher)).rejects.toBeInstanceOf(LookupFailed);
    // Not one request more went out than the ceiling.
    expect(google.calls).toHaveLength(LOOKUPS_A_DAY);
    // Companies House has a day's worth of its own.
    const companies = wire({ "/search/companies": { items: [] } });
    await expect(find("company", "hartley", env, companies.fetcher)).resolves.toEqual([]);
  });

  it("costs nothing when what was typed is read as a link, because nothing is asked", async () => {
    const nobody = wire({});
    for (let i = 0; i < LOOKUPS_A_DAY + 20; i++) await find("facebook", "https://www.facebook.com/hartleyplumbing", {}, nobody.fetcher);
    expect(nobody.calls).toHaveLength(0);
  });
});
