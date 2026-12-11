import { describe, expect, it } from "vitest";
import { firstUrl, joinUrls, MAX_URLS, openable, shortUrl, titleFromUrl, urlsOf } from "./urls";

describe("urls", () => {
  it("splits on lines, trims, and drops blanks and repeats", () => {
    expect(urlsOf(" https://a.example \n\nhttps://b.example\r\nhttps://a.example ")).toEqual(["https://a.example", "https://b.example"]);
    expect(urlsOf("")).toEqual([]);
    expect(urlsOf(null)).toEqual([]);
    expect(urlsOf(undefined)).toEqual([]);
  });
  it("joins them the way the core stores them", () => {
    expect(joinUrls(["https://a.example", " ", "https://b.example", "https://a.example"])).toBe("https://a.example\nhttps://b.example");
  });
  it("takes the first address for a plain open", () => {
    expect(firstUrl("https://a.example\nhttps://b.example")).toBe("https://a.example");
    expect(firstUrl("")).toBe("");
  });
  it("adds a scheme to a bare address and leaves a full one alone", () => {
    expect(openable("example.com/login")).toBe("https://example.com/login");
    expect(openable("http://example.com")).toBe("http://example.com");
    expect(openable("ftp://files.example")).toBe("ftp://files.example");
  });
  it("shortens an address for a list", () => {
    expect(shortUrl("https://www.example.com/")).toBe("example.com");
    expect(shortUrl("http://login.example.com/a?b")).toBe("login.example.com/a?b");
  });
  it("matches the core's limit", () => {
    expect(MAX_URLS).toBe(20);
  });
});

describe("a title from a web address", () => {
  it("is the site's own name, without www, subdomains or the ending", () => {
    expect(titleFromUrl("https://github.com/login")).toBe("Github");
    expect(titleFromUrl("accounts.google.com/signin?x=1")).toBe("Google");
    expect(titleFromUrl("https://www.fastmail.com")).toBe("Fastmail");
    expect(titleFromUrl("https://user:pw@www.bbc.co.uk:443/")).toBe("Bbc");
  });
  it("keeps a full IP address as it is", () => {
    expect(titleFromUrl("http://192.168.1.1:8006/")).toBe("192.168.1.1");
  });
  it("is empty while what is typed is not an address yet", () => {
    for (const half of ["", "g", "github", "github.", "github.c", "https://", "192.168", "not an address.com"]) expect(titleFromUrl(half), half).toBe("");
  });
});
