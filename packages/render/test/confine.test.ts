import { expect, test } from "vitest";
import { confined } from "../src/confine.js";

test("browsers and containers start without a network, and other programs as they are", () => {
  const browser = confined("/cache/chrome-headless-shell", ["--headless", "--remote-debugging-pipe"]);
  expect(browser).toEqual(expect.arrayContaining(["--headless", "--proxy-server=http://127.0.0.1:1", expect.stringContaining("disable_non_proxied_udp")]));
  expect(confined("docker", ["run", "--rm", "image"])).toEqual(["run", "--network=none", "--rm", "image"]);
  expect(confined("/usr/bin/docker", ["build", "."])).toEqual(["build", "."]);
  expect(confined("ffmpeg", ["-i", "film.mp4"])).toEqual(["-i", "film.mp4"]);
});
