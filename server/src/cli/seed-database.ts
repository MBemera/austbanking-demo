import { loadSettings } from "../config/settings.js";
import { openDatabase } from "../models/database.js";
import { loadCasesFromDisk } from "../services/caseLoader.js";
import { seedDatabase } from "../services/seedData.js";
import { installProcessLogging, logger } from "../utils/logger.js";

installProcessLogging();

const settings = loadSettings();
const database = openDatabase(settings.databasePath);

seedDatabase(database);
const caseLoad = loadCasesFromDisk(database);
database.close();

logger.info("Seeded database", { databasePath: settings.databasePath, casesLoaded: caseLoad.loaded.length });
