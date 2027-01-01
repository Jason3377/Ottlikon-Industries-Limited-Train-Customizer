/*
 * Train Customizer: a visual train and track editor for Subway Builder.
 *
 * How this file is laid out:
 *   1. Settings you can tweak
 *   2. Stat definitions (labels, units, slider ranges)
 *   3. Library: saving, loading and registering with the game
 *   4. Editor state (what is open and what is being edited)
 *   5. Import and export
 *   6. Small interface pieces (buttons, sliders, icons)
 *   7. The train drawing
 *   8. The track drawing
 *   9. Popovers and side panels
 *  10. Comparing up to three trains or tracks
 *  11. The main window
 *  12. Styles
 *  13. Hooking into the game
 */
(function () {
    'use strict';

    const api = window.SubwayBuilderAPI;
    if (!api) {
        console.error('[Train Customizer] SubwayBuilderAPI not found.');
        return;
    }

    const React = api.utils.React;
    const h = React.createElement;

    // Must be captured here, before any "await", so saves go to this mod's file.
    const storage = api.storage.scoped();

    // ------------------------------------------------------------------
    // 1. Settings you can tweak
    // ------------------------------------------------------------------

    const CONFIG = {
        PAUSE_WHILE_OPEN: true,      // pause the game while the editor is open
        DEFAULT_UNITS: 'metric',     // 'metric' (km/h) or 'imperial' (mph)
        TOOLBAR_ICON: 'Train',       // any Lucide icon name
        MAX_DOORS: 8,                // most doors per side the editor offers
        SEAT_AREA: 0.45,             // floor one seated rider takes up, in m²
        LOST_FLOOR: 0.15,            // share of the floor lost to walls, cabs and equipment
    };

    // Where the two floor figures come from:
    //   SEAT_AREA is the middle of the 0.4 m² (seats along the wall) and 0.5 m² (seats
    //   in rows) in the US Transit Capacity and Quality of Service Manual, 2nd ed., part 5.
    //   LOST_FLOOR is worked out from seven real metros (Munich C2, Nuremberg G1, Warsaw,
    //   Sofia, Riyadh, London S7 and S8), using their published size, seats and standing
    //   riders at a stated density. They range from 7% to 25%, and average about 15%.

    // Every custom id starts with this. It is how the mod tells its own types
    // from built-in ones, so don't change it once you have saved trains.
    const ID_PREFIX = 'tc-';

    const STORAGE_KEY = 'library';
    const BACKUP_KEY = 'train-customizer-library';
    const EXPORT_FORMAT = 'train-customizer';

    // Keep in step with manifest.json. It is written into saves and exports, so a later
    // version can tell which one made them.
    const MOD_VERSION = '1.0.0';

    // The layout of saves and exports. Raise it only if an older version of the mod would
    // misread the new layout. Extra fields are fine, because older versions keep them.
    const DATA_VERSION = 1;

    // ------------------------------------------------------------------
    // 2. Stat definitions
    //    min/max/step only limit the sliders. "speed" marks values stored in
    //    metres per second but shown in km/h or mph, "percent" marks values
    //    stored as 0 to 1. "aboveZero" marks values that can't be 0. "auto" is
    //    what the game uses when a type leaves the value out.
    // ------------------------------------------------------------------

    const STATS = {
        // Train
        capacityPerCar:              { label: 'Riders per car', min: 10, max: 400, step: 5, aboveZero: true },
        seatsPerCar:                 { label: 'Seats per car', min: 0, max: 200, step: 1, auto: (stats) => Math.round(stats.capacityPerCar * 0.35) },
        doorsPerCarPerSide:          { label: 'Doors per side', min: 1, max: CONFIG.MAX_DOORS, step: 1, aboveZero: true, auto: (stats) => Math.min(8, Math.max(1, Math.round(stats.carLength / 6))) },
        maxSpeed:                    { label: 'Top speed', min: 5, max: 90, step: 0.5, aboveZero: true, speed: true },
        maxSpeedLocalStation:        { label: 'Top speed in stations', min: 2, max: 60, step: 0.5, aboveZero: true, speed: true, auto: (stats) => stats.maxSpeed },
        yardSpeedLimit:              { label: 'Top speed in yards', min: 1, max: 20, step: 0.5, aboveZero: true, speed: true, auto: () => 4.47 },
        maxAcceleration:             { label: 'Acceleration limit', unit: 'm/s²', min: 0.2, max: 3, step: 0.05, aboveZero: true },
        maxDeceleration:             { label: 'Braking', unit: 'm/s²', min: 0.2, max: 3, step: 0.05, aboveZero: true },
        maxLateralAcceleration:      { label: 'Cornering limit', unit: 'm/s²', min: 0.2, max: 2, step: 0.05, aboveZero: true },
        maxCantDeficiencyMm:         { label: 'Cant deficiency', unit: 'mm', min: 0, max: 300, step: 5, auto: (stats) => stats.maxLateralAcceleration * 150 },
        'slopeSpeedFactors.gentle':   { label: 'Speed kept on gentle slopes', unit: '%', min: 0.1, max: 1, step: 0.01, aboveZero: true, percent: true, auto: () => 0.9 },
        'slopeSpeedFactors.moderate': { label: 'Speed kept on moderate slopes', unit: '%', min: 0.1, max: 1, step: 0.01, aboveZero: true, percent: true, auto: () => 0.75 },
        'slopeSpeedFactors.steep':    { label: 'Speed kept on steep slopes', unit: '%', min: 0.1, max: 1, step: 0.01, aboveZero: true, percent: true, auto: () => 0.6 },
        // The five numbers of the acceleration curve. See getAcceleration() for how they work.
        'accelerationCurve.a0':       { label: 'Pull at standstill', unit: 'm/s²', min: 0.05, max: 3, step: 0.05 },
        'accelerationCurve.a1':       { label: 'Pull at the end of full pull', unit: 'm/s²', min: 0.05, max: 3, step: 0.05 },
        'accelerationCurve.v1':       { label: 'Full pull up to', min: 0.5, max: 60, step: 0.5, speed: true },
        'accelerationCurve.v2':       { label: 'Steeper fall from', min: 0.5, max: 90, step: 0.5, speed: true },
        'accelerationCurve.exponent': { label: 'How steep the fall is', min: 1, max: 4, step: 0.1, auto: (stats) => (stats.accelerationCurve ? 1 : undefined) },
        minCars:                     { label: 'Fewest cars', min: 1, max: 20, step: 1 },
        maxCars:                     { label: 'Most cars', min: 1, max: 20, step: 1 },
        defaultCars:                 { label: 'Cars on a new route', min: 1, max: 20, step: 1, auto: (stats) => stats.minCars },
        carsPerCarSet:               { label: 'Cars bought together', min: 1, max: 20, step: 1 },
        carLength:                   { label: 'Car length', unit: 'm', min: 8, max: 35, step: 0.05, aboveZero: true },
        trainWidth:                  { label: 'Car width', unit: 'm', min: 2, max: 4, step: 0.05, aboveZero: true },
        stopTimeSeconds:             { label: 'Shortest stop', unit: 's', min: 5, max: 120, step: 1 },
        turnaroundTimeSeconds:       { label: 'Turnaround time', unit: 's', min: 0, max: 600, step: 5, auto: () => 120 },
        carCost:                     { label: 'Price per car', unit: '$', min: 100000, max: 10000000, step: 50000 },
        trainOperationalCostPerHour: { label: 'Running cost per train', unit: '$/h', min: 0, max: 3000, step: 10 },
        carOperationalCostPerHour:   { label: 'Running cost per car', unit: '$/h', min: 0, max: 500, step: 5 },

        // Track
        baseTrackCost:                 { label: 'Track cost', unit: '$/m', min: 0, max: 200000, step: 1000 },
        trackMaintenanceCostPerMeter:  { label: 'Track upkeep', unit: '$/m/day', min: 0, max: 2000, step: 10 },
        baseStationCost:               { label: 'Station cost', unit: '$', min: 0, max: 200000000, step: 1000000 },
        stationMaintenanceCostPerYear: { label: 'Station upkeep', unit: '$/day', min: 0, max: 500000, step: 1000 },
        minStationLength:              { label: 'Shortest platform', unit: 'm', min: 10, max: 400, step: 1, aboveZero: true },
        maxStationLength:              { label: 'Longest platform', unit: 'm', min: 10, max: 500, step: 1, aboveZero: true },
        parallelTrackSpacing:          { label: 'Gap between tracks', unit: 'm', min: 1, max: 10, step: 0.05 },
        trackClearance:                { label: 'Side clearance', unit: 'm', min: 0, max: 5, step: 0.05 },
        minTurnRadius:                 { label: 'Tightest curve', unit: 'm', min: 10, max: 500, step: 1, aboveZero: true },
        minStationTurnRadius:          { label: 'Tightest station curve', unit: 'm', min: 10, max: 1000, step: 5, aboveZero: true, auto: () => 150 },
        maxCantMm:                     { label: 'Most banking in curves', unit: 'mm', min: 0, max: 300, step: 5, auto: () => 150 },
        maxSlopePercentage:            { label: 'Steepest slope', unit: '%', min: 0.5, max: 12, step: 0.1 },
        tphLimit:                      { label: 'Trains per hour limit', min: 1, max: 120, step: 1, aboveZero: true },
        crossoverSpeed:                { label: 'Crossover speed', min: 2, max: 40, step: 0.5, aboveZero: true, speed: true },
    };

    // Which stats each popover or side panel shows.
    const TRAIN_PARTS = {
        doors:    { title: 'Doors', stats: ['doorsPerCarPerSide'] },
        seats:    { title: 'Seats', stats: ['seatsPerCar'] },
        capacity: { title: 'Capacity', stats: ['capacityPerCar'] },
        engine:   { title: 'Speed and acceleration', stats: ['maxSpeed', 'maxAcceleration', 'maxDeceleration'] },
        cars:     { title: 'Length and frequency', stats: ['minCars', 'maxCars', 'carsPerCarSet', 'carLength', 'trainWidth', 'tphLimit'] },
        tracks:   { title: 'Runs on', stats: [] },
    };
    const TRACK_PARTS = {
        platform: { title: 'Stations', stats: ['minStationLength', 'maxStationLength', 'baseStationCost', 'stationMaintenanceCostPerYear'] },
        rails:    { title: 'Track', stats: ['baseTrackCost', 'trackMaintenanceCostPerMeter', 'parallelTrackSpacing', 'trackClearance'] },
        shape:    { title: 'Curves and slopes', stats: ['minTurnRadius', 'minStationTurnRadius', 'maxSlopePercentage', 'maxCantMm'] },
        speed:    { title: 'Speed', stats: ['maxSpeed', 'maxSpeedLocalStation', 'crossoverSpeed'] },
        traffic:  { title: 'Traffic', stats: ['tphLimit'] },
    };

    const CURVE_GROUP = 'Acceleration curve';

    // Every stat, grouped. Used by the "All stats" panel and the compare view.
    const ALL_STATS = {
        train: {
            'Passengers': ['capacityPerCar', 'seatsPerCar', 'doorsPerCarPerSide'],
            'Speed and handling': ['maxSpeed', 'maxSpeedLocalStation', 'yardSpeedLimit', 'maxAcceleration', 'maxDeceleration',
                'maxLateralAcceleration', 'maxCantDeficiencyMm', 'slopeSpeedFactors.gentle', 'slopeSpeedFactors.moderate', 'slopeSpeedFactors.steep'],
            [CURVE_GROUP]: ['accelerationCurve.a0', 'accelerationCurve.a1', 'accelerationCurve.v1', 'accelerationCurve.v2', 'accelerationCurve.exponent'],
            'Size': ['minCars', 'maxCars', 'defaultCars', 'carsPerCarSet', 'carLength', 'trainWidth'],
            'Stops and frequency': ['stopTimeSeconds', 'turnaroundTimeSeconds', 'tphLimit'],
            'Costs': ['carCost', 'trainOperationalCostPerHour', 'carOperationalCostPerHour'],
        },
        track: Object.fromEntries(Object.values(TRACK_PARTS).map((part) => [part.title, part.stats])),
    };

    // The real train shown in the crowding tip. Figures are for one car without a cab,
    // from Wikipedia's R160 page, read 1 January 2027. Lengths are in metres.
    const REAL_TRAIN = { name: 'New York subway (R160)', length: 18.352, width: 2.979, seats: 44, standing: 202 };

    // What Heavy Metro should have, used only in its own crowding tip.
    const HEAVY_METRO_SEATS = 30;

    // Seats per m² of the whole floor, and standing riders per m² of the space they
    // can stand in: the floor, minus walls and equipment, minus the seats.
    function getDensity({ length, width, seats, standing }) {
        const floor = Math.max(0.01, length * width);
        const standingSpace = floor * (1 - CONFIG.LOST_FLOOR) - seats * CONFIG.SEAT_AREA;
        const perMetre = standingSpace > 0 ? standing / standingSpace : Infinity;
        // Past 20 the seats fill nearly all the floor, so an exact number means nothing.
        const isImpossible = standing > 0 && perMetre > 20;
        return {
            seats: (seats / floor).toFixed(2),
            standing: standing === 0 ? '0' : isImpossible ? '>20' : perMetre.toFixed(1),
            isImpossible,
        };
    }

    function getTrainDensity(type) {
        const seats = readStat(type, 'seatsPerCar');
        const { carLength, trainWidth, capacityPerCar } = type.stats;
        return getDensity({ length: carLength, width: trainWidth, seats, standing: Math.max(0, capacityPerCar - seats) });
    }
    // One colour per column in the compare view.
    const COMPARE_COLORS = ['#2f7de1', '#d9630f', '#12a07c'];

    // Reads a stat, falling back to the value the game would use.
    // A dot in the key means a value inside another, like slopeSpeedFactors.gentle.
    function readStat(type, stat) {
        const value = stat.split('.').reduce((inner, key) => (inner == null ? undefined : inner[key]), type.stats);
        if (value != null) return value;
        return STATS[stat].auto ? STATS[stat].auto(type.stats) : undefined;
    }

    // Acceleration at a given speed, worked out the way the modding docs describe it:
    // a straight line from a0 to a1 up to speed v1, then constant power up to v2, then a
    // steeper fall. It never goes above maxAcceleration or below 0.05 m/s².
    function getAcceleration(stats, speed) {
        const curve = stats.accelerationCurve;
        if (!curve) return stats.maxAcceleration;
        const { a0, a1, v1, v2, exponent = 1 } = curve;
        let value;
        if (speed <= v1) value = v1 > 0 ? a0 + ((a1 - a0) * speed) / v1 : a0;
        else if (speed <= v2) value = (v1 * a1) / speed;
        else value = (v1 * a1 * v2 ** (exponent - 1)) / speed ** exponent;
        if (Number.isNaN(value)) return stats.maxAcceleration;
        return Math.max(0.05, Math.min(stats.maxAcceleration, value));
    }

    // Simulates a standing start on flat, straight track, in small time steps. Besides the
    // curve, the game limits how fast acceleration can change (MAX_JERK, in m/s³).
    // Returns { seconds, metres, samples: [{ time, speed, acceleration }] }.
    function simulateStart(stats) {
        const constants = api.utils.getConstants ? api.utils.getConstants() : {};
        const jerk = constants.MAX_JERK > 0 ? constants.MAX_JERK : 0.3;
        const step = 0.05;
        const samples = [{ time: 0, speed: 0, acceleration: 0 }];
        let time = 0, speed = 0, metres = 0, acceleration = 0;
        while (stats.maxSpeed - speed > 0.02 && time < 3600) {
            acceleration = Math.min(
                getAcceleration(stats, speed),
                acceleration + jerk * step,                         // building up
                Math.sqrt(2 * jerk * (stats.maxSpeed - speed)));    // easing off at top speed
            speed += acceleration * step;
            metres += speed * step;
            time += step;
            samples.push({ time, speed, acceleration });
        }
        return { seconds: time, metres, samples };
    }

    function writeStat(type, stat, value) {
        const [key, innerKey] = stat.split('.');
        if (innerKey) type.stats[key] = { ...type.stats[key], [innerKey]: value };
        else type.stats[key] = value;
    }

    // ------------------------------------------------------------------
    // 3. Library: saving, loading and registering with the game
    //    An item is { kind: 'train' | 'track', type: <the game's train record> }.
    //    The game uses one record for both a train and a track of the same id,
    //    so the "invisible" field hides the half we don't want in its menus.
    //    "basedOn" is the id of the built-in type an item started from.
    //
    //    Rule for every version: never drop anything found in the library. Saved games
    //    refer to these ids, and a newer version may have written things we don't know.
    // ------------------------------------------------------------------

    const copy = (value) => JSON.parse(JSON.stringify(value));
    const isOurs = (id) => id.startsWith(ID_PREFIX);
    const newId = () => ID_PREFIX + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);

    let library = {
        version: DATA_VERSION, savedAt: 0, units: CONFIG.DEFAULT_UNITS,
        items: [],
        deleted: [],      // deleted items, still given to the game so old saves keep working
        unreadable: [],   // entries this version can't use, kept as they are
    };
    let hasMissingTracks = false;   // true if a train lists a track the game doesn't know yet

    const findSaved = (id) => library.items.find((item) => item.type.id === id);

    // Built-in types, plus any from other mods. These are protected: the editor
    // shows and copies them but never changes them.
    function getBuiltIn(kind) {
        const hiddenHalf = kind === 'train' ? 'train' : 'track';
        return Object.values(api.trains.getTrainTypes())
            .filter((type) => type && type.stats && type.appearance && !findSaved(type.id)
                && type.invisible !== true && type.invisible !== hiddenHalf)
            // The game reads a missing or empty track list as "its own track".
            .map((type) => (type.compatibleTrackTypes && type.compatibleTrackTypes.length ? type : { ...type, compatibleTrackTypes: [type.id] }));
    }

    // Every track a train can be assigned to.
    function getTracks() {
        const custom = library.items.filter((item) => item.kind === 'track').map((item) => item.type);
        return [...getBuiltIn('track'), ...custom];
    }

    // If a game update adds a stat that older trains don't have, borrow it from the
    // built-in type the item started from. Stats with a known default are left alone.
    function fillMissingStats(type, basedOn) {
        const source = api.trains.getTrainType(basedOn) || api.trains.getTrainType('heavy-metro');
        for (const [key, value] of Object.entries((source && source.stats) || {})) {
            const hasDefault = STATS[key] && STATS[key].auto;
            if (typeof value === 'number' && type.stats[key] == null && !hasDefault) type.stats[key] = value;
        }
    }

    // Gives one item to the game. Registering an existing id replaces it.
    function registerItem(item, isDeleted = false) {
        const type = copy(item.type);
        fillMissingStats(type, item.basedOn);
        if (item.kind === 'track') {
            type.invisible = 'train';
            type.compatibleTrackTypes = [type.id];
        } else {
            type.invisible = 'track';
            // Skip tracks the game doesn't know, such as one from a removed mod.
            const known = type.compatibleTrackTypes.filter((id) => api.trains.getTrainType(id));
            if (known.length < type.compatibleTrackTypes.length) hasMissingTracks = true;
            type.compatibleTrackTypes = known;
        }
        if (isDeleted) type.invisible = true;
        api.trains.registerTrainType(type);
    }

    function registerLibrary() {
        hasMissingTracks = false;
        // Tracks go first, because trains refer to them.
        for (const kind of ['track', 'train']) {
            for (const list of [library.deleted, library.items]) {
                for (const item of list.filter((other) => other.kind === kind)) {
                    try {
                        registerItem(item, list === library.deleted);
                    } catch (error) {
                        console.error('[Train Customizer] Could not register', item.type.name, error);
                    }
                }
            }
        }
    }

    // A library from a newer version of the mod can be used but not changed, so this
    // version can't damage it. Returns true, and says why, if changes are off.
    function isReadOnly() {
        if (library.version <= DATA_VERSION) return false;
        api.ui.showNotification('Your trains were saved by a newer version of Train Customizer. Update the mod to change them.', 'error', 'Not saved');
        return true;
    }

    // Saves go to the mod's own file, plus a backup copy that can be read
    // instantly at startup, before a saved game needs the trains.
    function saveLibrary() {
        if (library.version > DATA_VERSION) return;
        // Always later than the last save, even if the computer's clock was moved back.
        library.savedAt = Math.max(Date.now(), library.savedAt + 1);
        library.modVersion = MOD_VERSION;
        saveBackup();
        storage.set(STORAGE_KEY, library);
    }

    function saveBackup() {
        try {
            localStorage.setItem(BACKUP_KEY, JSON.stringify(library));
        } catch (error) {
            console.warn('[Train Customizer] Backup copy not saved.', error);
        }
    }

    // Enough structure to show and register an item. This is looser than checkItem() on
    // purpose: a train saved under older rules must still load, or saved games lose it.
    function isReadable(item) {
        const type = item && item.type;
        return Boolean(type) && (item.kind === 'train' || item.kind === 'track')
            && typeof type.id === 'string' && isOurs(type.id) && typeof type.name === 'string'
            && Boolean(type.stats) && typeof type.stats === 'object'
            && Boolean(type.appearance) && typeof type.appearance.color === 'string'
            && (item.kind === 'track' || Array.isArray(type.compatibleTrackTypes))
            && Object.keys(STATS).every((key) => {
                const value = readStat(type, key);
                return value == null || Number.isFinite(value);
            });
    }

    // Sorts a stored library into what this version can use and what it can only keep.
    function readLibrary(data) {
        if (!data || !Array.isArray(data.items)) return null;
        const list = (value) => (Array.isArray(value) ? value : []);
        const entries = [...data.items, ...list(data.unreadable)];
        const result = {
            ...data,   // keeps fields added by newer versions
            version: Number(data.version) || 1,
            savedAt: Number(data.savedAt) || 0,
            units: data.units === 'imperial' ? 'imperial' : 'metric',
            items: entries.filter(isReadable),
            deleted: list(data.deleted).filter(isReadable),
            unreadable: [...entries, ...list(data.deleted)].filter((item) => !isReadable(item)),
        };
        if (result.unreadable.length) console.warn(`[Train Customizer] Kept ${result.unreadable.length} saved entries this version can't read.`);
        return result;
    }

    async function loadLibrary() {
        // Instant load from the backup copy.
        try {
            const backup = readLibrary(JSON.parse(localStorage.getItem(BACKUP_KEY)));
            if (backup) {
                library = backup;
                registerLibrary();
            }
        } catch (error) {
            console.warn('[Train Customizer] Backup copy not readable.', error);
        }

        // Whichever copy is newer wins, and the other one is brought up to date.
        const stored = readLibrary(await storage.get(STORAGE_KEY));
        if (stored && stored.savedAt > library.savedAt) {
            library = stored;
            registerLibrary();
            saveBackup();
            refresh();
        } else if (library.savedAt > (stored ? stored.savedAt : 0)) {
            storage.set(STORAGE_KEY, library);
        }
    }

    // Problems that make an item unusable. An empty list means it is fine.
    function checkItem(item) {
        const type = item && item.type;
        if (!type || typeof type.id !== 'string' || !isOurs(type.id)) return ['It has no valid id.'];
        if (item.kind !== 'train' && item.kind !== 'track') return ['It is neither a train nor a track.'];

        const problems = [];
        const stats = type.stats || {};
        if (typeof type.name !== 'string' || !type.name.trim()) problems.push('Give it a name.');
        if (typeof type.description !== 'string') problems.push('The description is missing.');
        if (!type.appearance || !/^#[0-9a-f]{6}$/i.test(type.appearance.color)) problems.push('The colour is not valid.');
        for (const key of Object.keys(STATS)) {
            const value = type.stats && readStat(type, key);
            if (value != null && (!Number.isFinite(value) || value < 0)) {
                problems.push(`${STATS[key].label} must be a number of 0 or more.`);
            }
        }

        // The game ignores a 0 for these, or a train or track would stop working with one.
        const shown = Object.values(ALL_STATS[item.kind]).flat();
        for (const key of shown.filter((name) => STATS[name].aboveZero)) {
            if (type.stats && readStat(type, key) === 0) problems.push(`${STATS[key].label} must be above 0.`);
        }
        for (const key of shown.filter((name) => STATS[name].percent)) {
            if (type.stats && readStat(type, key) > 1) problems.push(`${STATS[key].label} can't be above 100%.`);
        }

        const curve = stats.accelerationCurve;
        if (item.kind === 'train' && curve) {
            if (!['a0', 'a1', 'v1', 'v2'].every((key) => Number.isFinite(curve[key]))) problems.push('The acceleration curve is missing a number.');
            else if (curve.v1 > curve.v2) problems.push('In the acceleration curve, the steeper fall starts before full pull ends.');
        }

        if (item.kind === 'train') {
            if (!Array.isArray(type.compatibleTrackTypes) || !type.compatibleTrackTypes.length) problems.push('Pick at least one track.');
            if (![stats.minCars, stats.maxCars, stats.carsPerCarSet].every((n) => Number.isInteger(n) && n >= 1)) problems.push('Car counts must be whole numbers of 1 or more.');
            if (stats.minCars > stats.maxCars) problems.push('Fewest cars is higher than most cars.');
            if (stats.seatsPerCar > stats.capacityPerCar) problems.push('There are more seats than riders per car.');
        } else if (stats.minStationLength > stats.maxStationLength) {
            problems.push('Shortest platform is longer than the longest.');
        }
        return problems;
    }

    // The game's own check. It rejects tracks it hasn't met yet, which includes the
    // one being saved, so a built-in track stands in for the real list here.
    const checkWithGame = (type) => api.trains.validateTrainType({ ...type, compatibleTrackTypes: ['heavy-metro'] });

    // Clashes between a train and a track it runs on: too long for the platforms,
    // or more trains per hour than the track allows.
    function getClashes(train, track) {
        const length = train.stats.maxCars * train.stats.carLength;
        return {
            tooLong: length > track.stats.maxStationLength + 0.01,
            tooFrequent: train.stats.tphLimit > track.stats.tphLimit,
            length: Math.round(length),
        };
    }

    // Alerts for the open train or track. They show up on both sides of a clash.
    function getAlerts(item) {
        const own = item.type;
        const isTrain = item.kind === 'train';
        const trains = [...getBuiltIn('train'), ...library.items.filter((other) => other.kind === 'train').map((other) => other.type)];
        const partners = isTrain
            ? getTracks().filter((track) => own.compatibleTrackTypes.includes(track.id))
            : trains.filter((train) => (train.compatibleTrackTypes || [train.id]).includes(own.id));

        const alerts = [];
        for (const partner of partners) {
            const [train, track] = isTrain ? [own, partner] : [partner, own];
            const { tooLong, tooFrequent, length } = getClashes(train, track);
            const trainName = isTrain ? 'This train' : train.name;
            const trackName = isTrain ? track.name : 'this track';
            if (tooLong) {
                alerts.push({ about: 'length', text: `${trainName} can be ${length} m long, but platforms on ${trackName} stop at ${round(track.stats.maxStationLength, 1)} m.` });
            }
            if (tooFrequent) {
                alerts.push({ about: 'frequency', text: `${trainName} allows ${train.stats.tphLimit} trains per hour, but ${trackName} allows ${track.stats.tphLimit}.` });
            }
        }
        return alerts;
    }

    // Things worth knowing that don't stop you from saving.
    function getWarnings(item) {
        if (item.kind !== 'train') return [];
        const { stats, compatibleTrackTypes } = item.type;
        const warnings = [];
        if (!getTracks().some((track) => compatibleTrackTypes.includes(track.id))) {
            warnings.push('None of its tracks exist any more. Pick another one.');
        }
        if (stats.minCars % stats.carsPerCarSet || stats.maxCars % stats.carsPerCarSet) {
            warnings.push(`Car counts don't divide evenly into sets of ${stats.carsPerCarSet}.`);
        }
        const newRouteCars = readStat(item.type, 'defaultCars');
        if (newRouteCars < stats.minCars || newRouteCars > stats.maxCars) {
            warnings.push(`New routes start with ${newRouteCars} cars, which is outside the ${stats.minCars} to ${stats.maxCars} range.`);
        }
        return warnings;
    }

    // ------------------------------------------------------------------
    // 4. Editor state
    //    Edits live in "drafts" until saved, so switching between trains
    //    never loses work. Nothing here runs while the editor is closed.
    // ------------------------------------------------------------------

    const editor = {
        open: false,
        locked: false,         // true if the simulation was resumed behind the editor
        pausedByUs: false,
        theme: 'light',
        selectedId: null,      // a key from keyOf()
        drafts: {},            // id -> edited copy of an item
        popover: null,         // { part, x, y }
        panel: null,           // 'stats', 'share', 'new' or 'delete'
        compare: null,         // { kind, keys } while comparing. Keys come from keyOf().
    };

    let redraw = null;         // set while the window is on screen
    let themeWatcher = null;

    function refresh() {
        if (redraw) redraw();
    }

    function update(changes) {
        Object.assign(editor, changes);
        refresh();
    }

    // A built-in type is a train and a track with the same id, so its key says which
    // one is meant. Your own items use their id as the key.
    const BUILT_IN_KEY = 'built-in:';
    const keyOf = (item) => (item.isProtected ? `${BUILT_IN_KEY}${item.kind}:${item.type.id}` : item.type.id);

    const listBuiltIn = (kind) => getBuiltIn(kind).map((type) => ({ kind, type, isProtected: true }));

    function getItem(key) {
        if (key && key.startsWith(BUILT_IN_KEY)) {
            return ['train', 'track'].flatMap(listBuiltIn).find((item) => keyOf(item) === key);
        }
        return editor.drafts[key] || findSaved(key);
    }

    const isDirty = (id) => {
        const draft = editor.drafts[id];
        return Boolean(draft) && JSON.stringify(draft) !== JSON.stringify(findSaved(id));
    };

    // Saved items first, then drafts that were never saved.
    function listItems(kind) {
        const unsaved = Object.values(editor.drafts).filter((draft) => !findSaved(draft.type.id));
        return [...library.items.map((item) => getItem(item.type.id)), ...unsaved].filter((item) => item.kind === kind);
    }

    function openEditor() {
        if (editor.open) return;
        let pausedByUs = false;
        if (CONFIG.PAUSE_WHILE_OPEN && !api.gameState.isPaused()) {
            api.actions.setPause(true);
            pausedByUs = true;
        }
        // Follow the game's light or dark mode while the window is open.
        const readTheme = () => update({ theme: api.ui.getResolvedTheme() });
        themeWatcher = new MutationObserver(readTheme);
        themeWatcher.observe(document.documentElement, { attributes: true });

        if (!getItem(editor.selectedId)) {
            const first = listItems('train')[0] || listItems('track')[0] || listBuiltIn('train')[0];
            editor.selectedId = first ? keyOf(first) : null;
        }
        update({ open: true, locked: false, pausedByUs, popover: null, panel: null, theme: api.ui.getResolvedTheme() });
    }

    function closeEditor() {
        if (!editor.open) return;
        const resume = editor.pausedByUs && !editor.locked;
        if (themeWatcher) themeWatcher.disconnect();
        themeWatcher = null;
        update({ open: false, locked: false, pausedByUs: false, popover: null, panel: null });
        if (resume) api.actions.setPause(false);
    }

    function select(key) {
        update({ selectedId: key, popover: null, panel: null, compare: null });
    }

    // Starts comparing the selected item with the next one of the same kind.
    function startCompare(item) {
        const others = [...listItems(item.kind), ...listBuiltIn(item.kind)].map(keyOf).filter((key) => key !== keyOf(item));
        update({ compare: { kind: item.kind, keys: [keyOf(item), ...others.slice(0, 1)] }, popover: null, panel: null });
    }

    function setCompared(column, key) {
        const keys = [...editor.compare.keys];
        if (key) keys[column] = key;
        else keys.splice(column, 1);
        update({ compare: { ...editor.compare, keys } });
    }

    // Applies a change to the draft of one item. "change" edits the copy it is given.
    function edit(id, change) {
        const draft = copy(getItem(id));
        change(draft.type);
        editor.drafts[id] = draft;
        refresh();
    }

    // Gives a train a curve, or null for the same acceleration at every speed.
    const setCurve = (id, curve) => edit(id, (type) => { type.stats.accelerationCurve = curve && copy(curve); });

    // A plain starting curve based on the train's own numbers.
    const makeCurve = ({ maxAcceleration, maxSpeed }) => ({
        a0: maxAcceleration, a1: maxAcceleration, v1: round(maxSpeed * 0.4, 1), v2: round(maxSpeed * 0.75, 1), exponent: 2,
    });

    // "seatsBefore" is how many seats there were when typing started. Without it, typing
    // 150 would pass through 1 and 15 and leave the train with a single seat.
    const setStat = (id, stat, value, seatsBefore) => edit(id, (type) => {
        writeStat(type, stat, value);
        // Fewer riders than seats makes no sense, so seats follow capacity down.
        if (stat === 'capacityPerCar' && type.stats.seatsPerCar != null) {
            type.stats.seatsPerCar = Math.min(seatsBefore ?? type.stats.seatsPerCar, value);
        }
    });

    // Starts a new draft from a built-in type or from one of your own.
    function createFrom({ kind, type: template }) {
        const type = copy(template);
        const stats = type.stats;
        type.id = newId();
        const own = getItem(template.id);   // undefined if the template is built in
        type.name = `${template.name} ${own ? 'copy' : 'custom'}`;
        if (!/^#[0-9a-f]{6}$/i.test(type.appearance.color)) type.appearance.color = '#3b82f6';

        // These would quietly override or redirect the numbers you set here.
        delete type.trackConversions;
        delete type.compatibleStationTrackTypes;
        delete stats.operationalCostsByTrackType;

        if (kind === 'train') {
            if (!own) {
                const trackIds = getTracks().map((track) => track.id);
                const wanted = new Set([template.id, ...(template.compatibleTrackTypes || [])]);
                type.compatibleTrackTypes = [...wanted].filter((id) => trackIds.includes(id));
            }
        } else {
            type.compatibleTrackTypes = [type.id];
        }

        editor.drafts[type.id] = { kind, type, basedOn: own ? own.basedOn : template.id };
        select(type.id);
    }

    function saveItem(id) {
        if (isReadOnly()) return;
        const item = copy(getItem(id));
        item.type.name = item.type.name.trim();
        const problems = [...checkItem(item), ...checkWithGame(item.type)];
        if (problems.length) {
            api.ui.showNotification(problems[0], 'error', 'Not saved');
            return;
        }
        const index = library.items.findIndex((other) => other.type.id === id);
        if (index >= 0) library.items[index] = item;
        else library.items.push(item);
        delete editor.drafts[id];

        registerItem(item);
        saveLibrary();
        refresh();
        api.ui.showNotification(`${item.type.name} is ready to use.`, 'success', 'Saved');
        const alerts = getAlerts(item);
        if (alerts.length) api.ui.showNotification(alerts[0].text + (alerts.length > 1 ? ` There are ${alerts.length} alerts in total.` : ''), 'warning', 'Check this');
    }

    function revertItem(id) {
        delete editor.drafts[id];
        if (findSaved(id)) refresh();
        else select(null);
    }

    // How much of the current map uses this type. Only called when you press Delete.
    function countUses(id) {
        return {
            trains: Object.values(api.gameState.getTrains() || {}).filter((train) => train.trainType === id).length,
            routes: Object.values(api.gameState.getRoutes() || {}).filter((route) => route.trainType === id).length,
            tracks: Object.values(api.gameState.getTracks() || {}).filter((track) => track.trackType === id).length,
        };
    }

    // Deleted items stay registered but hidden. The game can't unregister a type, and
    // saved games that use one would otherwise lose their trains after a restart.
    function deleteItem(id) {
        const saved = findSaved(id);
        if (saved && isReadOnly()) return;
        delete editor.drafts[id];
        if (saved) {
            library.items = library.items.filter((item) => item !== saved);
            library.deleted = [...library.deleted.filter((item) => item.type.id !== id), saved];
            registerItem(saved, true);
            saveLibrary();
        }
        select(null);
    }

    // Used on the track page: lets one of your trains run on this track, or stops it.
    function toggleTrainOnTrack(trainId, trackId) {
        if (isReadOnly()) return;
        const saved = findSaved(trainId);
        const turnOn = !saved.type.compatibleTrackTypes.includes(trackId);
        const change = (item) => {
            const others = item.type.compatibleTrackTypes.filter((id) => id !== trackId);
            item.type.compatibleTrackTypes = turnOn ? [...others, trackId] : others;
        };
        const savedCopy = copy(saved);
        change(savedCopy);
        if (!savedCopy.type.compatibleTrackTypes.length) {
            api.ui.showNotification('A train needs at least one track.', 'error');
            return;
        }
        library.items[library.items.indexOf(saved)] = savedCopy;
        if (editor.drafts[trainId]) change(editor.drafts[trainId]);
        registerItem(savedCopy);
        saveLibrary();
        refresh();
    }

    // ------------------------------------------------------------------
    // 5. Import and export
    // ------------------------------------------------------------------

    // Exports one item, or everything if no id is given. A train brings along
    // the custom tracks it runs on.
    function exportText(id) {
        let items = library.items;
        if (id) {
            const item = findSaved(id);
            const tracks = library.items.filter((other) => other !== item && other.kind === 'track'
                && item.kind === 'train' && item.type.compatibleTrackTypes.includes(other.type.id));
            items = [...tracks, item];
        }
        return JSON.stringify({ format: EXPORT_FORMAT, version: DATA_VERSION, modVersion: MOD_VERSION, items }, null, 2);
    }

    // Adds items from exported text. Never overwrites: an item whose id you
    // already have comes in as a copy, unless it is exactly the same.
    function importText(text) {
        if (isReadOnly()) return 'Update the mod first.';
        let data;
        try {
            data = JSON.parse(text);
        } catch (error) {
            return 'That is not valid JSON.';
        }
        if (!data || data.format !== EXPORT_FORMAT || !Array.isArray(data.items)) return 'That is not a Train Customizer export.';
        if (data.version > DATA_VERSION) return 'That was made with a newer version of Train Customizer. Update the mod to import it.';

        const good = [];
        let skipped = 0;
        for (const item of data.items) {
            const isUsable = isReadable(item) && checkItem(item).length === 0 && checkWithGame(item.type).length === 0;
            const isRepeated = isUsable && good.some((other) => other.type.id === item.type.id);
            if (isUsable && !isRepeated) good.push(item);
            else skipped += 1;
        }
        const skippedText = skipped ? ` Skipped ${skipped} that could not be read.` : '';
        if (!good.length) return 'Nothing in that file could be read.';

        const fresh = good.filter((item) => JSON.stringify(item.type) !== JSON.stringify((findSaved(item.type.id) || {}).type));
        if (!fresh.length) return `You already have ${good.length === 1 ? 'this one' : 'all of these'}.${skippedText}`;

        // Give clashing items a new id, and point trains at the renamed tracks.
        const renamed = {};
        for (const item of fresh) {
            if (findSaved(item.type.id)) renamed[item.type.id] = newId();
        }
        const added = fresh.map((item) => {
            const result = copy(item);
            if (renamed[result.type.id]) {
                result.type.id = renamed[result.type.id];
                result.type.name += ' (imported)';
            }
            result.type.compatibleTrackTypes = (result.type.compatibleTrackTypes || []).map((id) => renamed[id] || id);
            return result;
        });

        // Importing something you deleted brings it back.
        library.deleted = library.deleted.filter((item) => !added.some((other) => other.type.id === item.type.id));
        library.items.push(...added);
        registerLibrary();
        saveLibrary();
        editor.selectedId = added[added.length - 1].type.id;
        editor.compare = null;
        refresh();
        const alreadyThere = good.length - fresh.length;
        return `Added ${added.length}.` + (alreadyThere ? ` You already had ${alreadyThere}.` : '') + skippedText;
    }

    function downloadText(text, filename) {
        const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    // ------------------------------------------------------------------
    // 6. Small interface pieces
    // ------------------------------------------------------------------

    // Simple line icons on a 24 x 24 grid.
    const ICONS = {
        close: 'M6 6l12 12M18 6L6 18',
        plus: 'M12 5v14M5 12h14',
        person: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 21c0-4 3-7 7-7s7 3 7 7',
        // A train seat from the side: reclined back, cushion, armrest and legs
        seat: 'M6.200 3h2.300a2 2 0 0 1 2 1.700L11.800 13h5.700a2 2 0 0 1 2 2v.5a2 2 0 0 1-2 2H9.700a2 2 0 0 1-2-1.700L4.700 5A1.600 1.600 0 0 1 6.200 3zM12 9h5M10.500 17.500V21M17 17.500V21',
        speed: 'M4.500 18a9 9 0 1 1 15 0M12 14l4-5',
        alert: 'M12 3.500L2.500 20h19zM12 10v4.500M12 17.500h0',
        sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
        share: 'M12 15V3M8 7l4-4 4 4M5 13v7h14v-7',
        curve: 'M4 20C4 10 10 4 20 4M10 20c0-6 4-10 10-10',
        signal: 'M8 3h8v12H8zM12 15v6M12 7h0M12 11h0',
        trash: 'M5 7h14M10 4h4M7 7l1 13h8l1-13',
        lock: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4',
        compare: 'M6 20V10M12 20V4M18 20v-7',
        copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
    };

    function Icon({ name, size = 16, ...rest }) {
        return h('svg', {
            width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
            strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, ...rest,
        }, h('path', { d: ICONS[name] }));
    }

    // A question mark that shows a tip on hover or focus. It uses the game's own
    // tooltip, so it looks like the built-in tips, with a simple one as a stand-in.
    function HelpTip({ label, children, style }) {
        const { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } = api.utils.components || {};
        const mark = { type: 'button', className: 'tc-help', 'aria-label': label, onClick: (event) => event.stopPropagation() };
        if (Tooltip && TooltipTrigger && TooltipContent && TooltipProvider) {
            return h('span', { className: 'tc-help-spot', style },
                h(TooltipProvider, { delayDuration: 100 }, h(Tooltip, null,
                    h(TooltipTrigger, { asChild: true }, h('button', mark, '?')),
                    h(TooltipContent, { style: { maxWidth: 300, zIndex: 60 } }, children))));
        }
        return h('span', { className: 'tc-help-spot', style }, h('button', mark, '?'), h('span', { className: 'tc-tip', role: 'tooltip' }, children));
    }

    function Button({ icon, label, children, variant = '', ...rest }) {
        return h('button', { type: 'button', className: `tc-button ${variant}`, 'aria-label': label, title: label, ...rest },
            icon && h(Icon, { name: icon }), children);
    }

    // Speeds are stored in m/s. This is the factor for what the player sees.
    const speedFactor = () => (library.units === 'imperial' ? 2.23694 : 3.6);
    const speedUnit = () => (library.units === 'imperial' ? 'mph' : 'km/h');
    const round = (value, digits) => Number(value.toFixed(digits));

    // How a stat is shown: its unit, and the factor from the stored value to the shown one.
    function getDisplay(stat) {
        const info = STATS[stat];
        if (info.speed) return { unit: speedUnit(), factor: speedFactor(), digits: 1 };
        if (info.percent) return { unit: info.unit, factor: 100, digits: 0 };
        return { unit: info.unit, factor: 1, digits: 2 };
    }

    function saveNumber(item, stat, number, seatsBefore) {
        if (!Number.isFinite(number) || number < 0) return;
        setStat(item.type.id, stat, STATS[stat].step === 1 ? Math.round(number) : number, seatsBefore);
    }

    // Reads a typed number. Accepts 1,500 and 1'500 as thousands, and 1,5 as one and a half.
    function parseNumber(text) {
        const plain = text.replace(/[\s'’]/g, '');
        if (!plain) return NaN;
        const hasThousands = /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(plain);
        return Number(hasThousands ? plain.replace(/,/g, '') : plain.replace(',', '.'));
    }

    // The number itself. Protected types show plain text. You can type values
    // beyond the slider's range.
    function StatNumber({ item, stat, inputId }) {
        const [typing, setTyping] = React.useState(null);
        const seatsRef = React.useRef(undefined);
        const { unit, factor, digits } = getDisplay(stat);
        const value = readStat(item.type, stat);

        if (value == null && stat.startsWith('accelerationCurve.')) {
            return h('span', { className: 'tc-number is-protected' }, h('output', null, 'no curve'));
        }
        if (item.isProtected) {
            return h('span', { className: 'tc-number is-protected' },
                h('output', null, value == null ? 'not set' : round(value * factor, digits).toLocaleString('en-US')), unit && h('span', null, unit));
        }
        return h('span', { className: 'tc-number' },
            h('input', {
                id: inputId, type: 'text', inputMode: 'decimal', 'aria-label': `${STATS[stat].label}, ${item.type.name}`,
                value: typing ?? (value == null ? '' : round(value * factor, digits).toLocaleString('en-US')),
                onFocus: (event) => { seatsRef.current = item.type.stats.seatsPerCar; event.target.select(); },
                onChange: (event) => {
                    const text = event.target.value;
                    setTyping(text);
                    saveNumber(item, stat, parseNumber(text) / factor, seatsRef.current);
                },
                onBlur: () => setTyping(null),
            }),
            unit && h('span', null, unit));
    }

    // One stat with its number and slider.
    function StatField({ item, stat }) {
        const info = STATS[stat];
        const value = readStat(item.type, stat) ?? info.min;
        const max = stat === 'seatsPerCar' ? item.type.stats.capacityPerCar : info.max;
        return h('div', { className: 'tc-field' },
            h('label', { htmlFor: `tc-${stat}` }, info.label),
            h(StatNumber, { item, stat, inputId: `tc-${stat}` }),
            h('input', {
                type: 'range', 'aria-label': `${info.label} slider`, disabled: item.isProtected,
                min: Math.min(info.min, value), max: Math.max(max, value), step: info.step, value,
                onChange: (event) => saveNumber(item, stat, Number(event.target.value)),
            }));
    }

    // A standing start, drawn like the game's own graphs: speed over time on top and
    // acceleration over time below. The dots can be dragged, and each one has dashed
    // lines to both axes that show its exact values.
    const GRAPH = { width: 270, height: 272, left: 32, right: 258, speedTop: 10, speedBottom: 110, pullTop: 148, pullBottom: 248 };

    const formatSeconds = (seconds) => `${round(seconds, seconds < 9.95 ? 1 : 0)} s`;

    // Places the labels of one axis. `ends` are the fixed labels at both ends and `marks`
    // are the values of the dots. Marks are nudged apart so they stay readable.
    function spreadLabels(ends, marks, gap) {
        const low = Math.min(ends[0].at, ends[1].at) + gap;
        const high = Math.max(ends[0].at, ends[1].at) - gap;
        const used = new Set(ends.map((label) => label.text));
        const placed = marks
            .filter((label) => !used.has(label.text) && used.add(label.text))
            .map((label) => ({ ...label, at: clamp(label.at, low, high) }))
            .sort((a, b) => a.at - b.at);
        for (let i = 1; i < placed.length; i++) placed[i].at = Math.max(placed[i].at, placed[i - 1].at + gap);
        for (let i = placed.length - 1; i >= 0; i--) {
            placed[i].at = Math.min(placed[i].at, i === placed.length - 1 ? high : placed[i + 1].at - gap);
        }
        return [...ends, ...placed];
    }

    function CurveGraph({ item }) {
        const { stats } = item.type;
        const curve = stats.accelerationCurve;
        const svgRef = React.useRef(null);
        const dragRef = React.useRef(null);   // { handle, chart, duration } while dragging
        const run = simulateStart(stats);

        // Scales. Time stays put during a drag, so the dot doesn't run away from the pointer.
        const duration = Math.max(0.05, dragRef.current ? dragRef.current.duration : run.seconds);
        const toX = (time) => GRAPH.left + (time / duration) * (GRAPH.right - GRAPH.left);
        const charts = {
            speed: { top: GRAPH.speedTop, bottom: GRAPH.speedBottom, max: Math.max(0.01, stats.maxSpeed), format: (speed) => `${round(speed * speedFactor(), 0)}` },
            acceleration: { top: GRAPH.pullTop, bottom: GRAPH.pullBottom, max: Math.max(0.05, stats.maxAcceleration), format: (value) => value.toFixed(value >= 0.995 ? 1 : 2) },
        };
        const toY = (chart, value) => charts[chart].bottom - (value / charts[chart].max) * (charts[chart].bottom - charts[chart].top);

        // About one point per pixel is enough for a smooth line.
        const drawLine = (chart) => {
            const visible = run.samples.filter((sample) => sample.time <= duration + 0.001);
            const skip = Math.ceil(visible.length / 250);
            const points = visible.filter((_, i) => i % skip === 0 || i === visible.length - 1);
            return `M${points.map((sample) => `${toX(sample.time).toFixed(1)} ${toY(chart, sample[chart]).toFixed(1)}`).join('L')}`;
        };

        // Where the dots are in this run. Ones the train never reaches sit at the end.
        const last = run.samples[run.samples.length - 1];
        const reach = (test) => run.samples.find(test) || last;
        const dots = {};
        if (curve) {
            const start = reach((sample) => sample.time > 0 && sample.acceleration >= getAcceleration(stats, sample.speed) - 0.005);
            if (start.speed < curve.v1) dots.start = start;
            dots.fall = reach((sample) => sample.speed >= curve.v2);
            // Drawn last, so it stays on top when both dots sit at the end.
            dots.power = reach((sample) => sample.speed >= curve.v1);
        }

        const drag = (event) => {
            if (!dragRef.current) return;
            const { handle, chart } = dragRef.current;
            const box = svgRef.current.getBoundingClientRect();
            const x = ((event.clientX - box.left) / box.width) * GRAPH.width;
            const y = ((event.clientY - box.top) / box.height) * GRAPH.height;
            const { top, bottom, max } = charts[chart];
            const time = clamp((x - GRAPH.left) / (GRAPH.right - GRAPH.left), 0, 1) * duration;
            const value = clamp((bottom - y) / (bottom - top), 0, 1) * max;
            const next = { ...curve };

            if (handle === 'start') {
                // The train already moves a little by the time it pulls fully, so work back to standstill.
                const share = clamp(dots.start ? dots.start.speed / curve.v1 : 0, 0, 0.6);
                next.a0 = round(clamp((value - curve.a1 * share) / (1 - share), 0.05, max), 2);
            }
            if (handle === 'power' && chart === 'acceleration') next.a1 = round(Math.max(0.05, value), 2);
            if (handle !== 'start') {
                const key = handle === 'power' ? 'v1' : 'v2';
                const setSpeed = (speed) => {
                    next[key] = round(key === 'v1' ? clamp(speed, 0.5, curve.v2) : clamp(speed, curve.v1, stats.maxSpeed), 2);
                };
                if (chart === 'speed') setSpeed(value);
                // On the lower graph you pick a time, and the speed at that time depends on
                // the new curve itself. A few rounds settle on the right one.
                else for (let i = 0; i < 6; i++) {
                    const { samples } = simulateStart({ ...stats, accelerationCurve: next });
                    setSpeed(samples[Math.min(samples.length - 1, Math.round(time / 0.05))].speed);
                }
            }
            setCurve(item.type.id, next);
        };
        const stop = () => { dragRef.current = null; refresh(); };

        const titles = { start: 'Pull when starting off', power: 'Where full pull ends', fall: 'Where the steeper fall starts' };
        const drawChart = (chart) => {
            const { top, bottom, max, format } = charts[chart];
            // The start dot only shapes the acceleration graph.
            const shown = Object.keys(dots).filter((name) => (name !== 'start' || chart === 'acceleration') && dots[name].time <= duration);
            const crossed = shown.filter((name) => dots[name] !== last);
            const times = spreadLabels(
                [{ at: GRAPH.left, text: '0 s' }, { at: GRAPH.right, text: formatSeconds(duration), isLast: true }],
                crossed.map((name) => ({ at: toX(dots[name].time), text: formatSeconds(dots[name].time), strong: true })), 30);
            const values = spreadLabels(
                [{ at: bottom, text: '0' }, { at: top, text: format(max) }],
                crossed.map((name) => ({ at: toY(chart, dots[name][chart]), text: format(dots[name][chart]), strong: true })), 12);
            return h('g', { key: chart, className: `tc-chart-${chart}` },
                crossed.map((name) => h('path', {
                    key: name, className: 'tc-graph-guide',
                    d: `M${GRAPH.left} ${toY(chart, dots[name][chart])}H${toX(dots[name].time)}V${bottom}`,
                })),
                h('path', { className: 'tc-graph-line', d: drawLine(chart) }),
                values.map((label, i) => h('text', { key: i, x: GRAPH.left - 7, y: label.at + 4, textAnchor: 'end', className: label.strong ? 'is-strong' : '' }, label.text)),
                times.map((label, i) => h('text', { key: i, x: label.isLast ? GRAPH.width - 1 : label.at, y: bottom + 17, textAnchor: label.isLast ? 'end' : 'middle', className: label.strong ? 'is-strong' : '' }, label.text)),
                shown.map((name) => h('circle', {
                    key: name, cx: toX(dots[name].time), cy: toY(chart, dots[name][chart]), r: 5.5, className: `tc-handle is-${name}`,
                    onPointerDown: (event) => {
                        if (item.isProtected) return;
                        event.currentTarget.setPointerCapture(event.pointerId);
                        dragRef.current = { handle: name, chart, duration };
                    },
                    onPointerMove: drag, onPointerUp: stop, onPointerCancel: stop,
                }, h('title', null, titles[name]))));
        };

        return h('div', null,
            h('div', { className: 'tc-graph-head' },
                h('span', null, 'Standing start'),
                h('span', null, `0 to ${charts.speed.format(stats.maxSpeed)} ${speedUnit()} in ${Math.round(run.seconds)} s over ${Math.round(run.metres).toLocaleString('en-US')} m`)),
            h('svg', { ref: svgRef, className: `tc-graph ${item.isProtected ? 'is-protected' : ''}`, viewBox: `0 0 ${GRAPH.width} ${GRAPH.height}`, role: 'img', 'aria-label': 'Speed and acceleration over time from a standing start' },
                drawChart('speed'), drawChart('acceleration')));
    }

    // The graph, a switch between flat and curved, and built-in curves to copy.
    function CurveEditor({ item }) {
        const { id, stats } = item.type;
        const curve = stats.accelerationCurve;
        const builtIn = getBuiltIn('train').filter((type) => type.stats.accelerationCurve);
        const choice = (label, on, next) => h('button', {
            type: 'button', className: 'tc-chip', 'aria-pressed': on, disabled: item.isProtected,
            onClick: () => !on && setCurve(id, next()),
        }, label);
        return h('div', { className: 'tc-curve' },
            h('div', { className: 'tc-chips' },
                choice('Curve', Boolean(curve), () => makeCurve(stats)),
                choice('Flat', !curve, () => null)),
            h(CurveGraph, { item }),
            h('p', { className: 'tc-note' }, `Top: speed in ${speedUnit()}. Bottom: acceleration in m/s².`
                + (curve && !item.isProtected ? ' Drag the dots to shape the curve.' : '')),
            !item.isProtected && builtIn.length > 0 && h('select', {
                id: 'tc-curve-copy', 'aria-label': 'Copy a built-in curve', value: '',
                onChange: (event) => setCurve(id, builtIn.find((type) => type.id === event.target.value).stats.accelerationCurve),
            }, h('option', { value: '', disabled: true }, 'Copy a built-in curve'), builtIn.map((type) => h('option', { key: type.id, value: type.id }, type.name))));
    }

    // ------------------------------------------------------------------
    // 7. The train drawing
    //    Everything sits on a 1000 x 360 canvas that scales to fit.
    // ------------------------------------------------------------------

    const CANVAS = { width: 1000, height: 360, middle: 180 };
    const WALL = 12;          // thickness of the train's side walls
    const CAB = 168;          // length of the driver's cab at the front
    const MAX_LANES = 6;      // most track types drawn under one train. The legend lists them all.
    const AISLE = 66;         // height of the centre strip that holds the numbers

    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

    // Opens a popover just below the part that was clicked.
    function openPart(part, event) {
        const stage = event.currentTarget.closest('.tc-stage');
        const box = stage.getBoundingClientRect();
        const target = event.currentTarget.getBoundingClientRect();
        // Long parts such as tracks open at the pointer. Keyboard clicks have no pointer.
        const x = event.clientX || target.left + target.width / 2;
        const y = target.height > 120 && event.clientY ? event.clientY + 14 : target.bottom + 10;
        update({
            panel: null,
            popover: {
                part,
                x: clamp(x - box.left - 145, 8, Math.max(8, box.width - 298)) + stage.scrollLeft,
                y: y - box.top + stage.scrollTop,
            },
        });
    }

    // A clickable part of a drawing that also works from the keyboard.
    function Hotspot({ part, label, children }) {
        const active = editor.popover && editor.popover.part === part;
        return h('g', {
            className: `tc-hotspot ${active ? 'is-active' : ''}`, role: 'button', tabIndex: 0, 'aria-label': label,
            onClick: (event) => { event.stopPropagation(); openPart(part, event); },
            onKeyDown: (event) => {
                if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openPart(part, event); }
            },
        }, h('title', null, label), children);
    }

    // Two rails and their sleepers, running the full width of the canvas.
    function Rails({ y, gauge, color }) {
        const sleepers = [];
        for (let x = 6; x < CANVAS.width; x += 18) sleepers.push(`M${x} ${y - gauge * 0.8}v${gauge * 1.6}`);
        const rail = (offset) => h('line', { x1: 0, x2: CANVAS.width, y1: y + offset, y2: y + offset, stroke: color, strokeWidth: 4 });
        return h('g', null,
            h('path', { d: sleepers.join(''), className: 'tc-sleepers' }),
            rail(-gauge / 2), rail(gauge / 2));
    }

    // Works out where the seats go: rows along both walls, in the gaps between doors.
    // Seats shrink until they all fit. Returns one path, which is cheap to draw.
    function drawSeats({ count, left, right, top, bottom, doors, doorWidth }) {
        const depth = (bottom - top - AISLE) / 2;
        const edges = [left, ...doors.flatMap((x) => [x - doorWidth / 2, x + doorWidth / 2]), right];
        const gaps = [];
        for (let i = 0; i < edges.length; i += 2) gaps.push([edges[i] + 3, edges[i + 1] - 3]);

        let size = 17, pitch, rows, perGap;
        do {
            size -= 1;
            pitch = size + 3;
            rows = Math.floor(depth / pitch);
            perGap = gaps.map(([from, to]) => Math.max(0, Math.floor((to - from) / pitch)));
        } while (size > 5 && 2 * rows * perGap.reduce((sum, n) => sum + n, 0) < count);

        // Half the seats go on each side. An odd one out goes on the top side.
        const seat = (x, y) => `M${x + 2} ${y}h${size - 4}q2 0 2 2v${size - 4}q0 2-2 2h${4 - size}q-2 0-2-2v${4 - size}q0-2 2-2z`;
        let path = '';
        const spotsPerRow = perGap.reduce((sum, n) => sum + n, 0);
        const drawSide = (seats, getY) => {
            for (let row = 0; row < rows && seats > 0; row++) {
                const used = Math.min(seats, spotsPerRow);
                // Share the row over the gaps in proportion to their size, mirrored
                // front to back, then centre each group in its gap.
                const shares = perGap.map(() => 0);
                for (let i = 0; i < used; i++) {
                    let spot = Math.floor(((i + 0.5) * spotsPerRow) / used);
                    let gap = 0;
                    while (spot >= perGap[gap]) spot -= perGap[gap++];
                    shares[gap] += 1;
                }
                shares.forEach((share, gap) => {
                    const start = (gaps[gap][0] + gaps[gap][1] - share * pitch + 3) / 2;
                    for (let i = 0; i < share; i++) path += seat(start + i * pitch, getY(row));
                });
                seats -= used;
            }
        };
        drawSide(Math.ceil(count / 2), (row) => top + 3 + row * pitch);
        drawSide(Math.floor(count / 2), (row) => bottom - 3 - row * pitch - size);
        return path;
    }

    // Light from the headlights. Drawn under the train and fading out along the track.
    function HeadlightBeams({ right, top, bottom }) {
        const start = right - 16;
        const beam = (y, outward) => h('path', {
            key: outward, fill: 'url(#tc-beam)',
            d: `M${start} ${y - outward * 9}L${CANVAS.width} ${y - outward * 44}V${y + outward * 34}L${start} ${y + outward * 7}z`,
        });
        return h('g', { className: 'tc-beams' },
            h('defs', null, h('linearGradient', { id: 'tc-beam', gradientUnits: 'userSpaceOnUse', x1: start, x2: CANVAS.width, y1: 0, y2: 0 },
                h('stop', { offset: 0, className: 'tc-beam-near' }), h('stop', { offset: 1, className: 'tc-beam-far' }))),
            beam(top + 35, 1), beam(bottom - 35, -1));
    }

    // Swept headlights that follow the curve of the nose, and red taillights at the back.
    function Lights({ left, right, top, bottom }) {
        const middle = CANVAS.middle;
        // A point on the nose's outline, "depth" inside it. t runs from the side (0) to the tip (1).
        const onNose = (t, depth) => {
            const u = 1 - t;
            const x = u * u * (right - 70) + 2 * u * t * right + t * t * right;
            const y = u * u * top + 2 * u * t * (top + 6) + t * t * middle;
            const dx = 2 * u * 70;
            const dy = 2 * u * 6 + 2 * t * (middle - top - 6);
            const size = Math.hypot(dx, dy);
            return [x - (dy / size) * depth, y + (dx / size) * depth];
        };
        // The lens starts as a thin point at the side and widens towards the tip.
        const steps = [0, 0.2, 0.4, 0.6, 0.8, 1];
        const lens = [
            ...steps.map((step) => onNose(0.36 + step * 0.32, -2)),
            ...[...steps].reverse().map((step) => onNose(0.36 + step * 0.32, step * 9)),
        ];
        const outline = (flip) => `M${lens.map(([x, y]) => `${x.toFixed(1)} ${(flip ? 2 * middle - y : y).toFixed(1)}`).join('L')}z`;
        const taillight = (y) => h('rect', { key: y, x: left - 4, y, width: 9, height: 28, rx: 3.5, className: 'tc-taillight' });
        return h('g', { className: 'tc-lights' },
            h('path', { d: outline(false), className: 'tc-headlight' }), h('path', { d: outline(true), className: 'tc-headlight' }),
            taillight(top + 20), taillight(bottom - 48));
    }

    // The driver's cab from above: curved windscreen, control desk and the driver's
    // seat, which carries the speed and acceleration.
    function Cab({ item, left, right, top, bottom }) {
        const { stats } = item.type;
        const middle = CANVAS.middle;
        const seat = { left: left + 12, right: right - 50, top: middle - 56, bottom: middle + 56 };
        const { accelerationCurve: curve, maxAcceleration } = stats;
        const peak = curve ? Math.min(maxAcceleration, Math.max(curve.a0, curve.a1)) : maxAcceleration;
        const textX = (seat.left + 10 + seat.right) / 2;

        // A band that follows the nose, a given distance behind it.
        const band = (front, back, inset) => {
            const edge = (depth) => [right - 62 - depth * 0.45, right - depth];
            const [frontEnd, frontTip] = edge(front);
            const [backEnd, backTip] = edge(back);
            const control = (tip) => tip + 1;
            return `M${frontEnd} ${top + inset}Q${control(frontTip)} ${top + inset + 8} ${frontTip} ${middle}Q${control(frontTip)} ${bottom - inset - 8} ${frontEnd} ${bottom - inset}`
                + `H${backEnd}Q${control(backTip)} ${bottom - inset - 8} ${backTip} ${middle}Q${control(backTip)} ${top + inset + 8} ${backEnd} ${top + inset}z`;
        };

        // Side window, the same on both sides.
        const sideWindow = (y) => h('rect', { x: left + 22, y: y - 4, width: 52, height: 8, rx: 3, className: 'tc-glass' });

        return h(Hotspot, { part: 'engine', label: 'Change speed and acceleration' },
            h('path', { d: band(11, 27, 14), className: 'tc-glass' }),
            h('path', { d: band(32, 44, 20), className: 'tc-desk' }),
            sideWindow(top), sideWindow(bottom),
            h('rect', { x: seat.left + 6, y: seat.top, width: seat.right - seat.left - 6, height: seat.bottom - seat.top, rx: 16, className: 'tc-driver-seat' }),
            h('rect', { x: seat.left, y: seat.top + 8, width: 11, height: seat.bottom - seat.top - 16, rx: 5.5, className: 'tc-desk' }),
            h('rect', { x: left + 2, y: top + WALL, width: right - left - 16, height: bottom - top - 2 * WALL, rx: 16, className: 'tc-area' }),
            h('text', { x: textX, y: middle - 17, textAnchor: 'middle', className: 'tc-value is-small' },
                `${round(stats.maxSpeed * speedFactor(), 0)} ${speedUnit()}`),
            h('text', { x: textX, y: middle - 2, textAnchor: 'middle', className: 'tc-small' }, 'top speed'),
            h('text', { x: textX, y: middle + 24, textAnchor: 'middle', className: 'tc-value is-small' }, `${round(peak, 2)} m/s²`),
            h('text', { x: textX, y: middle + 39, textAnchor: 'middle', className: 'tc-small' }, 'acceleration'));
    }

    // What the question mark next to the capacity says.
    function CrowdingTip({ item, density }) {
        // The built-in Heavy Metro should have 30 seats. The game's higher number leaves
        // no room to stand. This disappears by itself if the game corrects it.
        const seats = readStat(item.type, 'seatsPerCar');
        const isHeavyMetroMistake = item.isProtected && item.type.id === 'heavy-metro' && seats !== HEAVY_METRO_SEATS;
        const corrected = getTrainDensity({ stats: { ...item.type.stats, seatsPerCar: HEAVY_METRO_SEATS } });
        const real = getDensity(REAL_TRAIN);
        const line = (text, style) => h('span', { style: { display: 'block', ...style } }, text);
        return h(React.Fragment, null,
            h('strong', { style: { display: 'block' } }, 'Standing riders per m² of standing space'),
            line(`This train, full: ${density.standing}`),
            line(`${REAL_TRAIN.name}, full: ${real.standing}`),
            line('Hong Kong MTR: 4 to 6'),
            isHeavyMetroMistake && h('strong', { style: { display: 'flex', gap: 6, marginTop: 6 } },
                h(Icon, { name: 'alert', style: { flex: 'none' } }),
                `This looks off because of a mistake in the game. Heavy Metro should have only ${HEAVY_METRO_SEATS} seats per car, not ${seats}. With ${HEAVY_METRO_SEATS}, it would be ${corrected.standing} standing per m².`),
            density.isImpossible && !isHeavyMetroMistake && line('The seats leave almost no room for this many standing riders. Try fewer seats or a longer car.', { marginTop: 6 }),
            line(`Standing space is the floor minus ${Math.round(CONFIG.LOST_FLOOR * 100)}% for walls, cabs and equipment, minus ${CONFIG.SEAT_AREA} m² per seat.`, { marginTop: 6 }),
            line(`Seats per m² of whole floor: ${density.seats} here, ${real.seats} in New York.`, { marginTop: 6 }));
    }

    function TrainDrawing({ item }) {
        const { stats, appearance, compatibleTrackTypes } = item.type;
        const color = appearance.color;

        // Real cars are far too thin to draw on, so the width is exaggerated.
        const length = clamp(360 + stats.carLength * 16, 580, 780);
        const height = clamp(100 + stats.trainWidth * 30, 160, 220);
        const left = (CANVAS.width - length) / 2;
        const right = left + length;
        const top = CANVAS.middle - height / 2;
        const bottom = top + height;
        const cabin = { left: left + 14, right: right - CAB };   // the passenger area

        // Doors are spaced evenly along the passenger area.
        const doorCount = clamp(readStat(item.type, 'doorsPerCarPerSide'), 1, 12);
        const spacing = (cabin.right - cabin.left) / doorCount;
        const doorWidth = Math.min(40, spacing * 0.5);
        const doors = Array.from({ length: doorCount }, (_, i) => cabin.left + spacing * (i + 0.5));

        const seats = readStat(item.type, 'seatsPerCar');
        const seatShare = stats.capacityPerCar ? Math.round((seats / stats.capacityPerCar) * 100) : 0;
        const density = getTrainDensity(item.type);
        const center = (cabin.left + cabin.right) / 2;

        // One lane of rails for each track type this train can use. Names are in the
        // legend above the drawing, which wraps, so they can't run off the edge.
        const lanes = getTracks().filter((track) => compatibleTrackTypes.includes(track.id)).slice(0, MAX_LANES);
        const laneHeight = (height - 10) / Math.max(1, lanes.length);
        const laneY = (i) => top + 5 + laneHeight * (i + 0.5);

        const seatPath = drawSeats({ count: seats, left: cabin.left, right: cabin.right, top: top + WALL, bottom: bottom - WALL, doors, doorWidth });

        // The question mark sits right after the capacity figures.
        const helpX = center - 178 + 44 + String(stats.capacityPerCar).length * 17 + density.standing.length * 7 + 76;

        return h('div', { className: 'tc-figure' }, h('svg', { className: 'tc-drawing', viewBox: `0 0 ${CANVAS.width} ${CANVAS.height}` },

            // Tracks, underneath the train
            h(Hotspot, { part: 'tracks', label: 'Change which tracks it runs on' },
                h('rect', { x: 0, y: top, width: CANVAS.width, height, className: 'tc-trackbed' }),
                lanes.map((track, i) => h(Rails, {
                    key: track.id, y: laneY(i), gauge: Math.min(54, laneHeight * 0.5), color: track.appearance.color,
                }))),

            h(HeadlightBeams, { right, top, bottom }),

            // Body, with a rounded nose at the front
            h('path', {
                className: 'tc-body', stroke: color,
                d: `M${left + 16} ${top}H${right - 70}Q${right} ${top + 6} ${right} ${CANVAS.middle}Q${right} ${bottom - 6} ${right - 70} ${bottom}H${left + 16}q-16 0-16-16V${top + 16}q0-16 16-16z`,
            }),
            h('line', { x1: cabin.right, x2: cabin.right, y1: top + WALL, y2: bottom - WALL, className: 'tc-bulkhead' }),

            // Seats
            h(Hotspot, { part: 'seats', label: `Change seats (${seats} per car)` },
                h('rect', { x: cabin.left, y: top + WALL, width: cabin.right - cabin.left, height: height - 2 * WALL, className: 'tc-area' }),
                h('path', { className: 'tc-seats', d: seatPath }),
                h('g', { transform: `translate(${center + 48} ${CANVAS.middle})` },
                    h('rect', { x: 0, y: -24, width: 145, height: 48, rx: 8, className: 'tc-area' }),
                    h(Icon, { name: 'seat', size: 22, x: 6, y: -11 }),
                    h('text', { x: 36, y: -1, className: 'tc-value' }, seats),
                    h('text', { x: 36, y: 16, className: 'tc-caption' }, `seats, ${seatShare}%`),
                    h('text', { x: 42 + String(seats).length * 17, y: -2, className: 'tc-small' }, `${density.seats}/m²`))),

            // Capacity
            h(Hotspot, { part: 'capacity', label: `Change capacity (${stats.capacityPerCar} per car)` },
                h('g', { transform: `translate(${center - 178} ${CANVAS.middle})` },
                    h('rect', { x: 0, y: -24, width: 212, height: 48, rx: 8, className: 'tc-area' }),
                    h(Icon, { name: 'person', size: 24, x: 6, y: -12 }),
                    h('text', { x: 38, y: -1, className: 'tc-value' }, stats.capacityPerCar),
                    h('text', { x: 38, y: 16, className: 'tc-caption' }, 'riders per car'),
                    h('text', { x: 44 + String(stats.capacityPerCar).length * 17, y: -2, className: 'tc-small' }, `${density.standing}/m² standing`))),

            // Doors on both sides
            h(Hotspot, { part: 'doors', label: `Change doors (${doorCount} per side)` },
                doors.flatMap((x) => [[top, -1], [bottom, 1]].map(([y, outward]) => h('g', { key: `${x}-${y}` },
                    // The opening in the wall, then the two door leaves. They have
                    // slid apart and lie flat against the outside of the train.
                    h('rect', { x: x - doorWidth / 2, y: y - 4, width: doorWidth, height: 8, className: 'tc-doorway' }),
                    [-1, 1].map((end) => h('line', {
                        key: end, className: 'tc-door', stroke: color,
                        x1: x + end * (doorWidth * 0.5 + 2), x2: x + end * doorWidth * 0.85,
                        y1: y + outward * 5, y2: y + outward * 5,
                    })),
                    // Click area: one box over the whole door. It is drawn last so nothing
                    // cuts through its highlight, and boxes of nearby doors never overlap.
                    h('rect', { x: x - doorWidth, y: y - 12 + outward * 2.5, width: doorWidth * 2, height: 24, rx: 6, className: 'tc-area' }))))),

            // Driver's cab
            h(Cab, { item, left: cabin.right, right, top, bottom }),
            h(Lights, { left, right, top, bottom })),

            h(HelpTip, {
                label: 'How crowded is this?',
                style: { left: `${(helpX / CANVAS.width) * 100}%`, top: `${((CANVAS.middle - 6) / CANVAS.height) * 100}%` },
            }, h(CrowdingTip, { item, density })));
    }

    // Names of the tracks under the train. Click to change them.
    function TrackLegend({ item }) {
        const tracks = getTracks().filter((track) => item.type.compatibleTrackTypes.includes(track.id));
        return h('button', {
            type: 'button', className: 'tc-legend', title: item.isProtected ? 'Runs on' : 'Change which tracks it runs on',
            onClick: (event) => { event.stopPropagation(); openPart('tracks', event); },
        },
            h('span', null, tracks.length ? 'Runs on' : 'No track yet'),
            tracks.map((track) => h('span', { key: track.id, title: track.name },
                h('b', { style: { background: track.appearance.color } }), h('span', null, track.name))));
    }

    // The whole train as small blocks. Solid cars are the shortest train, outlined ones are optional.
    function TrainLength({ item }) {
        const { minCars, maxCars, carsPerCarSet, carLength, capacityPerCar, tphLimit } = item.type.stats;
        const range = (size) => {
            const low = Math.round(minCars * size).toLocaleString('en-US');
            const high = Math.round(maxCars * size).toLocaleString('en-US');
            return low === high ? low : `${low} to ${high}`;
        };
        const blocks = Array.from({ length: clamp(maxCars || 1, 1, 24) }, (_, i) => h('i', {
            key: i,
            className: `${i < minCars ? 'is-solid' : ''} ${carsPerCarSet > 1 && i && i % carsPerCarSet === 0 ? 'is-new-set' : ''}`,
        }));
        return h('button', {
            type: 'button', className: `tc-length ${getAlerts(item).length ? 'has-alert' : ''}`, title: 'Change train length and frequency',
            onClick: (event) => { event.stopPropagation(); openPart('cars', event); },
        },
            h('span', { className: 'tc-blocks' }, blocks),
            h('span', null, `${range(1)} cars, ${range(carLength)} m, ${range(capacityPerCar)} riders, up to ${tphLimit} trains/h`));
    }

    // ------------------------------------------------------------------
    // 8. The track drawing: two tracks with a platform between them
    // ------------------------------------------------------------------

    function TrackDrawing({ item }) {
        const { stats, appearance } = item.type;
        const offset = clamp(74 + stats.parallelTrackSpacing * 6, 80, 100);
        const middle = CANVAS.middle;
        const million = (value) => `$${round((value || 0) / 1e6, 1)}M`;

        // A small card with an icon and two lines of text.
        const card = (part, icon, x, title, caption) => h(Hotspot, { part, label: `Change ${TRACK_PARTS[part].title.toLowerCase()}` },
            h('rect', { x, y: middle - 26, width: 180, height: 52, rx: 10, className: 'tc-card' }),
            h(Icon, { name: icon, size: 22, x: x + 12, y: middle - 11 }),
            h('text', { x: x + 42, y: middle - 2, className: 'tc-value is-small' }, title),
            h('text', { x: x + 42, y: middle + 16, className: 'tc-caption' }, caption));

        return h('svg', { className: 'tc-drawing', viewBox: `0 0 ${CANVAS.width} ${CANVAS.height}` },
            h(Hotspot, { part: 'rails', label: 'Change track cost and spacing' },
                [-offset, offset].map((shift) => h('g', { key: shift },
                    h('rect', { x: 0, y: middle + shift - 40, width: CANVAS.width, height: 80, className: 'tc-trackbed' }),
                    h(Rails, { y: middle + shift, gauge: 44, color: appearance.color }))),
                h('text', { x: 10, y: middle - offset - 52, className: 'tc-track-name' },
                    `$${Math.round(stats.baseTrackCost).toLocaleString('en-US')} per metre, ${round(stats.parallelTrackSpacing, 2)} m between tracks`)),
            h(Hotspot, { part: 'platform', label: 'Change platforms and station cost' },
                h('rect', { x: 404, y: middle - 34, width: 384, height: 68, rx: 8, className: 'tc-platform' }),
                h('text', { x: 596, y: middle - 2, textAnchor: 'middle', className: 'tc-value is-small' },
                    `${round(stats.minStationLength, 0)} to ${round(stats.maxStationLength, 0)} m platform`),
                h('text', { x: 596, y: middle + 18, textAnchor: 'middle', className: 'tc-caption' }, `${million(stats.baseStationCost)} per station`)),
            card('speed', 'speed', 14, `${round(stats.maxSpeed * speedFactor(), 0)} ${speedUnit()}`, 'top speed'),
            card('shape', 'curve', 208, `${round(stats.minTurnRadius, 0)} m curve`, `${round(stats.maxSlopePercentage, 1)}% slope`),
            card('traffic', 'signal', 806, `${stats.tphLimit} trains/h`, 'most per hour'));
    }

    // On the track page: which of your trains may use this track.
    function TrainsOnTrack({ item }) {
        const trackId = item.type.id;
        const trains = library.items.filter((other) => other.kind === 'train');
        const builtIn = getBuiltIn('train').filter((type) => type.id === trackId || (type.compatibleTrackTypes || []).includes(trackId));
        if (!item.isProtected && !findSaved(trackId)) return h('p', { className: 'tc-note' }, 'Save this track, then choose which of your trains can use it.');
        if (!trains.length && !builtIn.length) return h('p', { className: 'tc-note' }, 'You have no saved trains yet. Make one to run it here.');
        return h('div', { className: 'tc-chips' },
            h('span', null, 'Trains on this track:'),
            builtIn.map((type) => h('span', { key: type.id, className: 'tc-chip is-protected', title: 'Built in, so it can\'t be changed' },
                h('b', { style: { background: type.appearance.color } }), type.name, h(Icon, { name: 'lock', size: 13 }))),
            trains.map(({ type }) => {
                const on = type.compatibleTrackTypes.includes(trackId);
                return h('button', {
                    key: type.id, type: 'button', className: 'tc-chip', 'aria-pressed': on,
                    onClick: () => toggleTrainOnTrack(type.id, trackId),
                }, h('b', { style: { background: type.appearance.color } }), type.name);
            }));
    }

    // ------------------------------------------------------------------
    // 9. Popovers and side panels
    // ------------------------------------------------------------------

    function ProtectedBadge() {
        return h('span', { className: 'tc-badge', title: 'Built in, so it can\'t be changed' }, h(Icon, { name: 'lock', size: 13 }), 'Protected');
    }

    function PopoverBody({ item, part }) {
        const { id, stats, compatibleTrackTypes } = item.type;
        const parts = item.kind === 'train' ? TRAIN_PARTS : TRACK_PARTS;
        const fields = parts[part].stats.map((stat) => h(StatField, { key: id + stat, item, stat }));

        if (part === 'seats' && !item.isProtected) {
            return [fields, h('div', { key: 'presets', className: 'tc-chips' }, [15, 35, 60].map((percent) => h('button', {
                key: percent, type: 'button', className: 'tc-chip',
                onClick: () => setStat(id, 'seatsPerCar', Math.round((stats.capacityPerCar * percent) / 100)),
            }, `${percent}%`)))];
        }
        if (part === 'engine') return [h(CurveEditor, { key: 'curve', item }), fields];
        if (part === 'speed') {
            return [fields, h('p', { key: 'note', className: 'tc-note' }, 'Trains also keep to their own top speed. The modding docs don\'t say whether the game applies the track\'s.')];
        }
        if (part === 'doors') {
            return [fields, h('p', { key: 'note', className: 'tc-note' }, 'More doors shorten busy stops.')];
        }
        if (part === 'tracks') {
            return getTracks().map((track) => h('label', { key: track.id, className: 'tc-check' },
                h('input', {
                    type: 'checkbox', disabled: item.isProtected, checked: compatibleTrackTypes.includes(track.id),
                    onChange: (event) => {
                        const checked = event.target.checked;
                        edit(id, (type) => {
                            const others = type.compatibleTrackTypes.filter((other) => other !== track.id);
                            type.compatibleTrackTypes = checked ? [...others, track.id] : others;
                        });
                    },
                }),
                h('b', { style: { background: track.appearance.color } }), track.name));
        }
        return fields;
    }

    function Popover({ item }) {
        const parts = item.kind === 'train' ? TRAIN_PARTS : TRACK_PARTS;
        const { part, x, y } = editor.popover;
        const boxRef = React.useRef(null);

        // Move up if it would run past the bottom of the drawing area.
        React.useLayoutEffect(() => {
            const box = boxRef.current;
            const stage = box.parentElement;
            const lowest = stage.scrollTop + stage.clientHeight - box.offsetHeight - 8;
            box.style.top = `${Math.max(stage.scrollTop + 8, Math.min(y, lowest))}px`;
        });

        return h('div', { className: 'tc-popover', ref: boxRef, style: { left: x, top: y }, onClick: (event) => event.stopPropagation() },
            h('header', null, h('strong', null, parts[part].title), item.isProtected && h(ProtectedBadge),
                h(Button, { icon: 'close', label: 'Close', variant: 'is-plain', onClick: () => update({ popover: null }) })),
            h(PopoverBody, { item, part }));
    }

    // The frame shared by every side panel.
    function SidePanel({ title, children }) {
        return h('aside', { className: 'tc-panel' },
            h('header', null, h('strong', null, title), h(Button, { icon: 'close', label: 'Close', variant: 'is-plain', onClick: () => update({ panel: null }) })),
            children);
    }

    function AllStatsPanel({ item }) {
        const { operationalCostsByTrackType } = item.type.stats;
        return h(SidePanel, { title: 'All stats' },
            item.kind === 'train' && operationalCostsByTrackType && h('p', { className: 'tc-note' }, 'Its running costs also depend on the track it is on.'),
            Object.entries(ALL_STATS[item.kind]).map(([name, stats]) => h('section', { key: name },
                h('h3', null, name),
                name === CURVE_GROUP && h(CurveEditor, { item }),
                // The curve's numbers only exist while the train has a curve.
                (name !== CURVE_GROUP || item.type.stats.accelerationCurve)
                    && stats.map((stat) => h(StatField, { key: keyOf(item) + stat, item, stat })))),
            h('section', null, h('h3', null, 'Description'),
                item.isProtected ? h('p', null, item.type.description) : h('textarea', {
                    id: 'tc-description', rows: 3, 'aria-label': 'Description', value: item.type.description,
                    onChange: (event) => edit(item.type.id, (type) => { type.description = event.target.value; }),
                })));
    }

    function NewPanel() {
        const list = (kind, types) => types.map((type) => h('button', {
            key: type.id, type: 'button', className: 'tc-row', onClick: () => createFrom({ kind, type }),
        }, h('b', { style: { background: type.appearance.color } }), type.name));
        return h(SidePanel, { title: 'Start from a template' },
            h('section', null, h('h3', null, 'New train, based on'), list('train', getBuiltIn('train'))),
            h('section', null, h('h3', null, 'New track, based on'), list('track', getBuiltIn('track'))),
            h('p', { className: 'tc-note' }, 'The built-in train stays as it is. You edit a copy.'));
    }

    function SharePanel({ item }) {
        const [text, setText] = React.useState('');
        const [message, setMessage] = React.useState('');
        const canExport = item && !item.isProtected && findSaved(item.type.id);

        const copyOut = async (output) => {
            try {
                await navigator.clipboard.writeText(output);
                setMessage('Copied.');
            } catch (error) {
                setText(output);
                setMessage('Copying was blocked, so the text is in the box below.');
            }
        };
        const readFile = async (event) => {
            const file = event.target.files[0];
            event.target.value = '';
            if (file) setMessage(importText(await file.text()));
        };

        return h(SidePanel, { title: 'Import and export' },
            h('section', null, h('h3', null, 'Export'),
                canExport && h('div', { className: 'tc-actions' },
                    h(Button, { onClick: () => downloadText(exportText(item.type.id), `${item.type.name.replace(/[^\w-]+/g, '-')}.json`) }, 'Save this one'),
                    h(Button, { onClick: () => copyOut(exportText(item.type.id)) }, 'Copy')),
                h('div', { className: 'tc-actions' },
                    h(Button, { disabled: !library.items.length, onClick: () => downloadText(exportText(), 'train-customizer-library.json') }, 'Save everything'),
                    h(Button, { disabled: !library.items.length, onClick: () => copyOut(exportText()) }, 'Copy')),
                h('p', { className: 'tc-note' }, 'Exports use the last saved version.')),
            h('section', null, h('h3', null, 'Import'),
                h('input', { id: 'tc-import-file', type: 'file', accept: '.json,application/json', 'aria-label': 'Choose a file to import', onChange: readFile }),
                h('textarea', { id: 'tc-import-text', rows: 6, placeholder: 'Or paste exported text here', value: text, onChange: (event) => setText(event.target.value) }),
                h(Button, { disabled: !text.trim(), onClick: () => setMessage(importText(text)) }, 'Import text')),
            message && h('p', { className: 'tc-note', role: 'status' }, message));
    }

    function DeletePanel({ item }) {
        const uses = React.useMemo(() => countUses(item.type.id), [item.type.id]);
        const inUse = uses.trains + uses.routes + uses.tracks > 0;
        return h(SidePanel, { title: `Delete ${item.type.name}?` },
            inUse && h('p', { className: 'tc-problem' }, item.kind === 'train'
                ? `This map uses it on ${uses.routes} routes and ${uses.trains} trains.`
                : `This map has ${uses.tracks} pieces of this track.`),
            h('p', { className: 'tc-note' }, 'It disappears from the menus. Saved games that already use it should keep working while this mod is on. Export it first if you might want it back.'),
            h('div', { className: 'tc-actions' },
                h(Button, { variant: 'is-danger', onClick: () => deleteItem(item.type.id) }, 'Delete'),
                h(Button, { onClick: () => update({ panel: null }) }, 'Keep it')));
    }

    // ------------------------------------------------------------------
    // 10. Comparing up to three trains or tracks
    //     Every stat is a row: one number per column, then one slider that
    //     holds a coloured handle for each column.
    // ------------------------------------------------------------------

    // Top of a column: pick what it shows, then save or undo changes made here.
    function CompareColumn({ column }) {
        const { kind, keys } = editor.compare;
        const key = keys[column];
        const item = getItem(key);
        const dirty = item && !item.isProtected && isDirty(key);
        const option = (other) => h('option', {
            key: keyOf(other), value: keyOf(other), disabled: keyOf(other) !== key && keys.includes(keyOf(other)),
        }, other.type.name || 'Unnamed');

        return h('div', null,
            h('label', null,
                h('b', { style: { background: item ? COMPARE_COLORS[column] : 'var(--tc-line)' } }),
                h('select', {
                    id: `tc-compare-${column}`, 'aria-label': `Column ${column + 1}`, value: item ? key : '',
                    onChange: (event) => setCompared(column, event.target.value),
                },
                    h('option', { value: '', disabled: !item || keys.length === 1 }, item ? 'Remove' : `Add a ${kind}`),
                    h('optgroup', { label: 'Yours' }, listItems(kind).map(option)),
                    h('optgroup', { label: 'Built in' }, listBuiltIn(kind).map(option)))),
            h('div', { className: 'tc-actions' },
                item && item.isProtected && h(ProtectedBadge),
                dirty && h(Button, { variant: 'is-primary', onClick: () => saveItem(key) }, 'Save'),
                dirty && findSaved(key) && h(Button, { onClick: () => revertItem(key) }, 'Undo')));
    }

    function CompareRow({ stat, items }) {
        const info = STATS[stat];
        const stored = items.map((item) => readStat(item.type, stat));
        const values = stored.map((value) => value ?? info.min);
        // The scale stretches if one of the values is outside the usual range.
        const min = Math.min(info.min, ...values);
        const max = Math.max(info.max, ...values);

        return h('div', { className: 'tc-compare-row' },
            h('span', null, info.label),
            [0, 1, 2].map((column) => (items[column]
                ? h(StatNumber, { key: keyOf(items[column]), item: items[column], stat })
                : h('span', { key: column }))),
            h('div', { className: 'tc-lanes' }, items.map((item, column) => {
                const share = max > min ? (values[column] - min) / (max - min) : 0;
                return h('input', {
                    key: keyOf(item), type: 'range', min, max, step: info.step, value: values[column], disabled: item.isProtected || stored[column] == null,
                    'aria-label': `${info.label}, ${item.type.name} slider`, title: item.type.name,
                    style: { '--color': COMPARE_COLORS[column], '--fill': `calc(6px + (100% - 13px) * ${share})` },
                    onChange: (event) => saveNumber(item, stat, Number(event.target.value)),
                });
            })));
    }

    function CompareView() {
        const { kind, keys } = editor.compare;
        const items = keys.map(getItem).filter(Boolean);
        return h(React.Fragment, null,
            h('div', { className: 'tc-title' },
                h('h2', null, `Compare ${kind}s`),
                h(Button, { onClick: () => update({ compare: null }) }, 'Done')),
            h('div', { className: 'tc-compare' },
                h('div', { className: 'tc-compare-row tc-compare-head' },
                    h('span', { className: 'tc-note' }, 'Drag a solid handle to change it. Hollow ones are protected.'),
                    [0, 1, 2].map((column) => h(CompareColumn, { key: column, column: column })),
                    h('span')),
                Object.entries(ALL_STATS[kind]).map(([name, stats]) => h('section', { key: name },
                    h('h3', null, name), stats.map((stat) => h(CompareRow, { key: stat, stat, items }))))));
    }

    // ------------------------------------------------------------------
    // 11. The main window
    // ------------------------------------------------------------------

    function Sidebar() {
        const group = (title, items) => h('section', null, h('h3', null, title),
            items.map((item) => {
                const { type, isProtected } = item;
                return h('button', {
                    key: keyOf(item), type: 'button', className: 'tc-row', title: type.name,
                    'aria-current': keyOf(item) === editor.selectedId && !editor.compare, onClick: () => select(keyOf(item)),
                },
                    h('b', { style: { background: type.appearance.color } }),
                    h('span', null, type.name || 'Unnamed'),
                    isProtected ? h(Icon, { name: 'lock', size: 13, className: 'tc-dim' }) : isDirty(type.id) && h('em', null, 'unsaved'));
            }),
            !items.length && h('p', { className: 'tc-note' }, 'None yet'));
        return h('nav', { className: 'tc-sidebar', 'aria-label': 'Your trains and tracks' },
            h(Button, { icon: 'plus', variant: 'is-primary', onClick: () => update({ panel: 'new', popover: null }) }, 'New'),
            group('Your trains', listItems('train')), group('Your tracks', listItems('track')),
            group('Built-in trains', listBuiltIn('train')), group('Built-in tracks', listBuiltIn('track')));
    }

    // Name, colour and drawing of the selected item, with the save bar underneath.
    function ItemEditor({ item }) {
        const { id, name, appearance } = item.type;
        const { isProtected } = item;
        const problems = isProtected ? [] : checkItem(item);
        const warnings = isProtected || problems.length ? [] : getWarnings(item);
        const alerts = problems.length ? [] : getAlerts(item);
        const dirty = isDirty(id);

        return h(React.Fragment, null,
            h('div', { className: 'tc-title' },
                h('input', {
                    id: 'tc-color', type: 'color', 'aria-label': 'Colour', disabled: isProtected, value: appearance.color,
                    onChange: (event) => edit(id, (type) => { type.appearance.color = event.target.value; }),
                }),
                isProtected ? h('h2', null, name, h(ProtectedBadge)) : h('input', {
                    id: 'tc-name', type: 'text', 'aria-label': 'Name', maxLength: 60, value: name,
                    onChange: (event) => edit(id, (type) => { type.name = event.target.value; }),
                }),
                !isProtected && h(Button, { icon: 'copy', label: 'Duplicate', onClick: () => createFrom(item) }),
                !isProtected && h(Button, { icon: 'trash', label: 'Delete', onClick: () => update({ panel: 'delete', popover: null }) }),
                h(Button, { icon: 'compare', onClick: () => startCompare(item) }, 'Compare'),
                h(Button, { icon: 'sliders', onClick: () => update({ panel: editor.panel === 'stats' ? null : 'stats', popover: null }) }, 'All stats')),

            h('div', { className: 'tc-work' }, h('div', { className: 'tc-stage', onClick: () => editor.popover && update({ popover: null }) },
                item.kind === 'train' && h(TrackLegend, { item }),
                item.kind === 'train' ? h(TrainDrawing, { item }) : h(TrackDrawing, { item }),
                item.kind === 'train' ? h(TrainLength, { item }) : h(TrainsOnTrack, { item }),
                editor.popover && h(Popover, { item })),
                // Sits beside the drawing, so Save stays within reach.
                editor.panel === 'stats' && h(AllStatsPanel, { item })),

            alerts.length > 0 && h('div', { className: 'tc-alerts', role: 'alert' },
                alerts.map(({ text }) => h('p', { key: text }, h(Icon, { name: 'alert' }), text))),

            isProtected ? h('footer', { className: 'tc-footer' },
                h('div', null, h('p', { className: 'tc-note' }, 'This one is built in, so it can\'t be changed. Make a copy to edit it.')),
                h(Button, { icon: 'copy', variant: 'is-primary', onClick: () => createFrom(item) }, 'Use as template'),
            ) : h('footer', { className: 'tc-footer' },
                h('div', null,
                    problems.map((text) => h('p', { key: text, className: 'tc-problem' }, text)),
                    warnings.map((text) => h('p', { key: text, className: 'tc-note' }, text)),
                    !problems.length && !warnings.length && h('p', { className: 'tc-note' }, dirty ? 'You have unsaved changes.' : 'Click any part of the drawing to change it.')),
                h(Button, { disabled: !dirty, onClick: () => revertItem(id) }, findSaved(id) ? 'Undo changes' : 'Discard'),
                h(Button, { variant: 'is-primary', disabled: !dirty || problems.length > 0, onClick: () => saveItem(id) }, 'Save')));
    }

    // If drawing the editor ever fails, this shows a message instead of letting the error
    // reach the game's own interface.
    class CrashGuard extends React.Component {
        constructor(props) {
            super(props);
            this.state = { failed: false };
        }

        static getDerivedStateFromError() {
            return { failed: true };
        }

        componentDidCatch(error) {
            console.error('[Train Customizer] The editor could not be drawn.', error);
        }

        render() {
            if (!this.state.failed) return this.props.children;
            return h('div', { className: 'tc-empty', role: 'alert' },
                h('p', null, 'Something in this train or track can\'t be shown. Your saved trains are safe.'),
                h(Button, { onClick: () => select(null) }, 'Go back'));
        }
    }

    function EditorWindow() {
        const windowRef = React.useRef(null);
        const [, rerender] = React.useReducer((count) => count + 1, 0);

        React.useEffect(() => {
            redraw = rerender;
            return () => { if (redraw === rerender) redraw = null; };
        }, []);

        // While open, keep typing from triggering the game's keyboard shortcuts.
        // Listening on the page body lets the editor's own key handling run first.
        React.useEffect(() => {
            if (!editor.open) return undefined;
            const stopKeys = (event) => {
                if (event.type === 'keydown' && event.key === 'Escape') {
                    if (editor.popover || editor.panel) update({ popover: null, panel: null });
                    else closeEditor();
                }
                // Let reload (Cmd+Shift+R) through.
                if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'r') event.stopPropagation();
            };
            windowRef.current.focus();
            document.body.addEventListener('keydown', stopKeys);
            document.body.addEventListener('keyup', stopKeys);
            return () => {
                document.body.removeEventListener('keydown', stopKeys);
                document.body.removeEventListener('keyup', stopKeys);
            };
        }, [editor.open]);

        // Closed means nothing is drawn and nothing runs.
        if (!editor.open) return null;

        const item = getItem(editor.selectedId);
        return h('div', { className: 'tc-backdrop', 'data-theme': editor.theme },
            h('div', { className: 'tc-window', ref: windowRef, tabIndex: -1, role: 'dialog', 'aria-label': 'Train Customizer' },
                h('header', { className: 'tc-header' },
                    h('strong', null, 'Train Customizer'),
                    h(Button, {
                        label: 'Switch speed units',
                        onClick: () => { library.units = library.units === 'imperial' ? 'metric' : 'imperial'; saveLibrary(); refresh(); },
                    }, speedUnit()),
                    h(Button, { icon: 'share', onClick: () => update({ panel: 'share', popover: null }) }, 'Import / export'),
                    h(Button, { icon: 'close', label: 'Close editor', onClick: closeEditor })),
                h('div', { className: 'tc-main' },
                    h(Sidebar),
                    // A new key per screen, so leaving a broken one clears the message.
                    h('main', null, h(CrashGuard, { key: editor.compare ? 'compare' : editor.selectedId || 'none' }, editor.compare ? h(CompareView) : item
                        ? h(ItemEditor, { item })
                        : h('div', { className: 'tc-empty' },
                            h('p', null, 'Pick a built-in train as a starting point, then click its parts to change them.'),
                            h(Button, { icon: 'plus', variant: 'is-primary', onClick: () => update({ panel: 'new' }) }, 'New train or track')))),
                    editor.panel === 'new' && h(NewPanel),
                    editor.panel === 'share' && h(SharePanel, { item }),
                    editor.panel === 'delete' && item && h(DeletePanel, { item }),
                    editor.locked && h('div', { className: 'tc-locked' },
                        h('p', null, 'The simulation is running, so the editor is resting.'),
                        h(Button, {
                            variant: 'is-primary',
                            onClick: () => { api.actions.setPause(true); update({ locked: false, pausedByUs: true }); },
                        }, 'Pause and keep editing')))));
    }

    // ------------------------------------------------------------------
    // 12. Styles. Change the colours in the first two blocks.
    // ------------------------------------------------------------------

    const CSS = `
    .tc-backdrop {
        --tc-bg: #ffffff; --tc-soft: #f4f4f5; --tc-line: #dcdce0; --tc-text: #18181b; --tc-dim: #5f5f68;
        --tc-strong: #18181b; --tc-on-strong: #ffffff; --tc-bed: #e4e4e7; --tc-sleeper: #b9b4ab; --tc-seat: #8d93a1; --tc-bad: #b91c1c; --tc-glass: #cfe5f4; --tc-beam: #ffd84d; --tc-warn: #8a4b00; --tc-warn-bg: #fff3d6;
        color-scheme: light;
    }
    .tc-backdrop[data-theme='dark'] {
        --tc-bg: #18181b; --tc-soft: #232327; --tc-line: #3a3a41; --tc-text: #f4f4f5; --tc-dim: #a6a6b0;
        --tc-strong: #f4f4f5; --tc-on-strong: #18181b; --tc-bed: #2b2b30; --tc-sleeper: #55514a; --tc-seat: #7b8190; --tc-bad: #fca5a5; --tc-glass: #2c4a5e; --tc-beam: #ffe08a; --tc-warn: #fcd34d; --tc-warn-bg: #3a2d10;
        color-scheme: dark;
    }

    /* Window */
    .tc-backdrop { position: fixed; inset: 0; pointer-events: auto; display: grid; place-items: center; padding: 24px; background: rgb(0 0 0 / .45); color: var(--tc-text); font-size: 14px; line-height: 1.4; }
    .tc-backdrop * { box-sizing: border-box; min-width: 0; }
    .tc-window { width: 100%; max-width: 1240px; height: 100%; max-height: 760px; display: flex; flex-direction: column; overflow: hidden; background: var(--tc-bg); border: 1px solid var(--tc-line); border-radius: 12px; box-shadow: 0 20px 50px rgb(0 0 0 / .35); outline: none; }
    .tc-header, .tc-title, .tc-footer { display: flex; align-items: center; gap: 8px; padding: 10px 16px; }
    .tc-header { border-bottom: 1px solid var(--tc-line); }
    .tc-header strong { flex: 1; font-size: 16px; }
    .tc-main { position: relative; flex: 1; min-height: 0; display: grid; grid-template-columns: 220px minmax(0, 1fr); }
    .tc-main main { display: flex; flex-direction: column; min-height: 0; }
    .tc-sidebar { overflow-y: auto; padding: 14px 12px; border-right: 1px solid var(--tc-line); background: var(--tc-soft); }
    .tc-sidebar .tc-button { width: 100%; }
    .tc-backdrop h3 { margin: 18px 0 6px; font-size: 13px; font-weight: 600; color: var(--tc-dim); }
    .tc-backdrop p { margin: 4px 0; }
    .tc-note { color: var(--tc-dim); font-size: 13px; }
    .tc-problem { color: var(--tc-bad); font-size: 13px; }
    .tc-empty, .tc-locked { margin: auto; padding: 24px; display: grid; gap: 14px; justify-items: center; text-align: center; max-width: 380px; }
    .tc-locked { position: absolute; inset: 0; max-width: none; align-content: center; background: var(--tc-bg); z-index: 5; }

    /* Controls */
    .tc-button, .tc-row, .tc-chip, .tc-length { font: inherit; color: inherit; cursor: pointer; }
    .tc-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 34px; padding: 0 12px; flex: none; white-space: nowrap; border: 1px solid var(--tc-line); border-radius: 8px; background: var(--tc-bg); }
    .tc-button:hover:not(:disabled), .tc-chip:hover, .tc-length:hover { background: var(--tc-bed); }
    .tc-button:disabled { opacity: .45; cursor: default; }
    .tc-button.is-primary { background: var(--tc-strong); color: var(--tc-on-strong); border-color: var(--tc-strong); }
    .tc-button.is-primary:hover:not(:disabled) { background: var(--tc-strong); opacity: .85; }
    .tc-button.is-danger { background: #b91c1c; color: #fff; border-color: #b91c1c; }
    .tc-button.is-plain { border: 0; padding: 0 8px; background: none; }
    .tc-backdrop :focus-visible { outline: 2px solid #3b82f6; outline-offset: 2px; }
    .tc-window:focus-visible { outline: none; }
    .tc-row { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 36px; padding: 6px 9px; border: 0; border-radius: 8px; background: none; text-align: left; }
    .tc-row span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tc-row em { font-size: 12px; font-style: normal; color: var(--tc-dim); }
    .tc-row:hover, .tc-row[aria-current='true'] { background: var(--tc-bed); }
    .tc-row svg { flex: none; }
    .tc-row b, .tc-chip b, .tc-check b, .tc-legend b, .tc-compare b { flex: none; width: 11px; height: 11px; border-radius: 50%; }
    .tc-chips { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px; }
    .tc-chip { display: inline-flex; align-items: center; gap: 7px; padding: 5px 12px; border: 1px solid var(--tc-line); border-radius: 99px; background: var(--tc-bg); }
    .tc-chip[aria-pressed='false'] { opacity: .6; border-style: dashed; }
    .tc-chip:disabled { cursor: default; }
    .tc-chip[aria-pressed='true'] { border-color: var(--tc-strong); }
    .tc-chip.is-protected { cursor: default; color: var(--tc-dim); }
    .tc-chip.is-protected:hover { background: var(--tc-bg); }
    .tc-badge { display: inline-flex; align-items: center; gap: 5px; flex: none; padding: 2px 9px; border: 1px solid var(--tc-line); border-radius: 99px; background: var(--tc-soft); color: var(--tc-dim); font-size: 12px; font-weight: 500; line-height: 1.4; }
    .tc-check { display: flex; align-items: center; gap: 9px; min-height: 34px; cursor: pointer; }
    .tc-check input { flex: none; margin: 0; }
    .tc-actions { display: flex; gap: 8px; margin: 8px 0; }
    .tc-actions .tc-button:first-child { flex: 1; }
    .tc-backdrop textarea, .tc-backdrop input[type='file'] { width: 100%; margin: 0 0 8px; font: inherit; font-size: 13px; color: inherit; }
    .tc-backdrop textarea, .tc-number { border: 1px solid var(--tc-line); border-radius: 8px; background: var(--tc-bg); }
    .tc-backdrop textarea { padding: 8px 10px; resize: vertical; }

    /* A stat: label and number on one line, slider below */
    .tc-field { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px 10px; margin: 0 0 12px; }
    .tc-number { display: flex; align-items: center; gap: 5px; padding: 0 9px; color: var(--tc-dim); font-size: 13px; }
    .tc-number input { width: 84px; height: 30px; border: 0; outline: none; background: none; color: var(--tc-text); font: inherit; text-align: right; font-variant-numeric: tabular-nums; }
    .tc-number.is-protected { min-height: 32px; border-color: transparent; background: none; }
    .tc-number output { color: var(--tc-text); font-variant-numeric: tabular-nums; }
    .tc-field input:disabled { cursor: default; }
    .tc-number:focus-within { outline: 2px solid #3b82f6; }
    .tc-field input[type='range'] { grid-column: 1 / -1; width: 100%; margin: 0; height: 20px; accent-color: var(--tc-strong); cursor: pointer; }

    .tc-curve { display: grid; gap: 6px; margin-bottom: 12px; }
    .tc-curve select { width: 100%; height: 34px; padding: 0 6px; border: 1px solid var(--tc-line); border-radius: 8px; background: var(--tc-bg); color: inherit; font: inherit; font-size: 13px; }
    .tc-graph { display: block; width: 100%; user-select: none; }
    .tc-graph text { font-size: 11px; fill: var(--tc-dim); }
    .tc-graph text.is-strong { fill: var(--tc-text); }
    .tc-graph-head { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 8px; margin: 4px 0 8px; font-size: 13px; }
    .tc-graph-head span + span { color: var(--tc-dim); }
    .tc-graph-line { fill: none; stroke: var(--tc-text); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
    .tc-graph-guide { fill: none; stroke: var(--tc-dim); stroke-dasharray: 3 3; }
    .tc-handle { fill: var(--tc-bg); stroke: var(--tc-text); stroke-width: 2.5; cursor: grab; touch-action: none; }
    .tc-handle.is-fall { cursor: ew-resize; }
    .tc-handle.is-start, .tc-chart-speed .tc-handle { cursor: ns-resize; }
    .tc-graph.is-protected .tc-handle { r: 4px; cursor: default; }

    /* Name, colour and save bar */
    .tc-title input[type='text'] { flex: 1; height: 38px; padding: 0 8px; border: 1px solid transparent; border-radius: 8px; background: none; color: inherit; font: inherit; font-size: 20px; font-weight: 600; }
    .tc-title h2 { flex: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin: 0; padding: 0 8px; font-size: 20px; font-weight: 600; line-height: 38px; }
    .tc-title input[type='text']:hover { border-color: var(--tc-line); }
    .tc-title input[type='color'] { flex: none; width: 34px; height: 34px; padding: 3px; border: 1px solid var(--tc-line); border-radius: 8px; background: none; cursor: pointer; }
    .tc-footer { border-top: 1px solid var(--tc-line); }
    .tc-footer > div { flex: 1; max-height: 90px; overflow-y: auto; }

    .tc-alerts { max-height: 96px; overflow-y: auto; padding: 8px 16px; background: var(--tc-warn-bg); color: var(--tc-warn); font-size: 13px; }
    .tc-alerts p { display: flex; gap: 8px; margin: 2px 0; }
    .tc-alerts svg { flex: none; margin-top: 1px; }

    /* Drawing area */
    .tc-work { position: relative; flex: 1; min-height: 0; display: flex; }
    .tc-stage { position: relative; flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; align-items: center; justify-content: safe center; gap: 10px; padding-bottom: 12px; }
    .tc-drawing { flex: none; display: block; width: 100%; min-width: 640px; user-select: none; }
    .tc-figure { position: relative; flex: none; width: 100%; min-width: 640px; }
    .tc-help-spot { position: absolute; transform: translateY(-50%); }
    .tc-help { display: grid; place-items: center; width: 17px; height: 17px; padding: 0; border: 1.5px solid var(--tc-dim); border-radius: 50%; background: var(--tc-bg); color: var(--tc-dim); font: 600 11px/1 inherit; font-family: inherit; cursor: help; }
    .tc-help:hover, .tc-help:focus-visible { border-color: var(--tc-text); color: var(--tc-text); }
    .tc-tip { position: absolute; z-index: 4; left: 50%; bottom: calc(100% + 7px); transform: translateX(-50%); width: 320px; padding: 8px 12px; border-radius: 8px; background: var(--tc-strong); color: var(--tc-on-strong); font-size: 12px; text-align: left; visibility: hidden; }
    .tc-help:hover + .tc-tip, .tc-help:focus-visible + .tc-tip { visibility: visible; }
    .tc-drawing text { fill: var(--tc-text); }
    .tc-drawing .tc-value { font-size: 27px; font-weight: 700; }
    .tc-drawing .tc-value.is-small { font-size: 18px; }
    .tc-drawing .tc-caption { font-size: 14px; fill: var(--tc-dim); }
    .tc-drawing .tc-track-name { font-size: 14px; }
    .tc-legend { display: flex; flex-wrap: wrap; gap: 6px 16px; width: 100%; padding: 8px 16px; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .tc-legend > span { display: inline-flex; align-items: center; gap: 7px; max-width: 100%; }
    .tc-legend > span > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tc-legend > span:first-child, .tc-dim { color: var(--tc-dim); }
    .tc-legend:hover { background: var(--tc-soft); }
    .tc-drawing .tc-small { font-size: 12px; fill: var(--tc-dim); }
    .tc-trackbed { fill: var(--tc-bed); }
    .tc-sleepers { stroke: var(--tc-sleeper); stroke-width: 6; }
    .tc-body { fill: var(--tc-bg); stroke-width: 6; }
    .tc-bulkhead { stroke: var(--tc-line); stroke-width: 2; }
    .tc-glass { fill: var(--tc-glass); stroke: var(--tc-seat); stroke-width: 1.5; }
    .tc-desk { fill: var(--tc-seat); }
    .tc-driver-seat { fill: var(--tc-soft); stroke: var(--tc-line); stroke-width: 1.5; }
    .tc-beams, .tc-lights { pointer-events: none; }
    .tc-beam-near { stop-color: var(--tc-beam); stop-opacity: .85; }
    .tc-beam-far { stop-color: var(--tc-beam); stop-opacity: 0; }
    .tc-headlight { fill: #fff3c4; stroke: #e0a800; stroke-width: 1.5; stroke-linejoin: round; }
    .tc-taillight { fill: #ef2b2d; stroke: #a30f12; stroke-width: 1.5; }
    .tc-seats { fill: var(--tc-seat); }
    .tc-doorway { fill: var(--tc-bg); }
    .tc-door { stroke-width: 5; stroke-linecap: round; }
    .tc-platform { fill: var(--tc-soft); stroke: var(--tc-sleeper); stroke-width: 2; }
    .tc-card { fill: var(--tc-bg); stroke: var(--tc-line); stroke-width: 1.5; }
    .tc-area { fill: transparent; }
    .tc-hotspot { cursor: pointer; outline: none; }
    .tc-hotspot:hover .tc-area, .tc-hotspot:focus-visible .tc-area, .tc-hotspot.is-active .tc-area { fill: rgb(59 130 246 / .14); }
    .tc-hotspot:hover .tc-trackbed, .tc-hotspot:focus-visible .tc-trackbed, .tc-hotspot.is-active .tc-trackbed,
    .tc-hotspot:hover .tc-platform, .tc-hotspot:focus-visible .tc-platform, .tc-hotspot.is-active .tc-platform,
    .tc-hotspot:hover .tc-card, .tc-hotspot:focus-visible .tc-card, .tc-hotspot.is-active .tc-card { stroke: #3b82f6; stroke-width: 2; }
    .tc-length { display: grid; gap: 8px; justify-items: center; padding: 8px 14px; border: 0; border-radius: 8px; background: none; }
    .tc-length.has-alert { color: var(--tc-warn); }
    .tc-blocks { display: flex; flex-wrap: wrap; justify-content: center; gap: 3px; }
    .tc-blocks i { width: 26px; height: 11px; border: 1.5px solid var(--tc-seat); border-radius: 3px; }
    .tc-blocks i.is-solid { background: var(--tc-seat); }
    .tc-blocks i.is-new-set { margin-left: 8px; }

    /* Popover and side panel */
    .tc-popover, .tc-panel { background: var(--tc-bg); border: 1px solid var(--tc-line); }
    .tc-popover { position: absolute; z-index: 2; width: 290px; padding: 6px 14px 12px; border-radius: 10px; max-height: calc(100% - 16px); overflow-y: auto; box-shadow: 0 10px 30px rgb(0 0 0 / .25); }
    .tc-popover header strong { flex: 1; }
    .tc-popover header, .tc-panel header { display: flex; align-items: center; justify-content: space-between; margin: 0 -8px 4px 0; }
    .tc-panel { position: absolute; z-index: 3; inset: 0 0 0 auto; width: 330px; max-width: 100%; padding: 10px 16px 20px; overflow-y: auto; border-width: 0 0 0 1px; box-shadow: -10px 0 30px rgb(0 0 0 / .15); }

    /* Compare view. Each column has its own colour, set as --color. */
    .tc-compare { flex: 1; min-height: 0; overflow: auto; padding: 0 16px 20px; }
    .tc-compare-row { display: grid; grid-template-columns: minmax(120px, 1fr) repeat(3, 132px) minmax(150px, 1.4fr); align-items: center; gap: 4px 12px; padding: 5px 0; border-bottom: 1px solid var(--tc-line); }
    .tc-compare-head { position: sticky; top: 0; z-index: 1; align-items: start; padding: 10px 0; background: var(--tc-bg); }
    .tc-compare-head label { display: flex; align-items: center; gap: 7px; }
    .tc-compare select { flex: 1; width: 100%; height: 34px; padding: 0 4px; border: 1px solid var(--tc-line); border-radius: 8px; background: var(--tc-bg); color: inherit; font: inherit; font-size: 13px; text-overflow: ellipsis; }
    .tc-compare-head .tc-actions { margin: 6px 0 0; gap: 4px; }
    .tc-compare-head .tc-button { height: 28px; padding: 0 8px; font-size: 12px; }
    .tc-compare .tc-number { width: 100%; }
    .tc-compare .tc-number input { flex: 1; width: 0; }
    .tc-compare .tc-number output { flex: 1; text-align: right; }
    .tc-compare .tc-number > span { flex: none; font-size: 12px; }
    .tc-lanes { display: grid; }
    .tc-lanes input { appearance: none; -webkit-appearance: none; display: block; width: 100%; height: 15px; margin: 0; background: linear-gradient(var(--color), var(--color)) 0 50% / var(--fill) 3px no-repeat, linear-gradient(var(--tc-line), var(--tc-line)) 0 50% / 100% 3px no-repeat; cursor: pointer; }
    .tc-lanes input::-webkit-slider-thumb { -webkit-appearance: none; width: 13px; height: 13px; border: 3px solid var(--color); border-radius: 50%; background: var(--color); }
    .tc-lanes input::-moz-range-thumb { box-sizing: border-box; width: 13px; height: 13px; border: 3px solid var(--color); border-radius: 50%; background: var(--color); }
    .tc-lanes input:disabled { cursor: default; opacity: 1; }
    .tc-lanes input:disabled::-webkit-slider-thumb { background: var(--tc-bg); }
    .tc-lanes input:disabled::-moz-range-thumb { background: var(--tc-bg); }

    @media (max-width: 1000px) {
        .tc-compare-row { grid-template-columns: repeat(3, minmax(0, 1fr)); }
        .tc-compare-row > :first-child, .tc-compare-row > .tc-lanes { grid-column: 1 / -1; }
    }
    @media (max-width: 760px) {
        .tc-backdrop { padding: 0; }
        .tc-window { max-height: none; border: 0; border-radius: 0; }
        .tc-main { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
        .tc-sidebar { max-height: 190px; border-right: 0; border-bottom: 1px solid var(--tc-line); }
        .tc-title { flex-wrap: wrap; }
        .tc-title input[type='text'] { flex: 1 1 60%; }
        .tc-stage { align-items: flex-start; }
    }`;

    function addStyles() {
        // Replace the old styles after a mod reload, so edits show up.
        const old = document.getElementById('tc-styles');
        if (old) old.remove();
        const style = document.createElement('style');
        style.id = 'tc-styles';
        style.textContent = CSS;
        document.head.appendChild(style);
    }

    // ------------------------------------------------------------------
    // 13. Hooking into the game
    // ------------------------------------------------------------------

    addStyles();
    loadLibrary().catch((error) => console.error('[Train Customizer] Could not load saved trains.', error));

    // Runs for every map. Reusing the same ids replaces the old button and window.
    api.hooks.onMapReady(() => {
        // Tracks from other mods may have arrived after this mod started.
        if (hasMissingTracks) registerLibrary();
        api.ui.addToolbarButton({
            id: 'train-customizer-button',
            icon: CONFIG.TOOLBAR_ICON,
            tooltip: 'Train Customizer',
            onClick: () => (editor.open ? closeEditor() : openEditor()),
        });
        api.ui.registerComponent('overlay', { id: 'train-customizer-editor', component: EditorWindow });
    });

    // If the game starts running behind the editor, the editor goes idle.
    api.hooks.onPauseChanged((isPaused) => {
        if (editor.open && CONFIG.PAUSE_WHILE_OPEN) update({ locked: !isPaused, popover: null });
    });

    // Leaving the map closes the editor without touching the pause state.
    api.hooks.onGameEnd(() => {
        editor.pausedByUs = false;
        closeEditor();
    });

    console.log('[Train Customizer] Loaded.');
})();
