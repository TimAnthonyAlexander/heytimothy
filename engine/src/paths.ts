import { homedir } from "node:os";
import { join } from "node:path";

export const homeDir = (): string => process.env.HEYTIMOTHY_HOME ?? join(homedir(), ".heytimothy");

export const settingsFile = (home: string): string => join(home, "settings.json");

export const databaseFile = (home: string): string => join(home, "heytimothy.db");
