import { afterAll, beforeAll } from "vitest";
import { startTestServer, stopTestServer } from "./helpers";

beforeAll(startTestServer);
afterAll(stopTestServer);
