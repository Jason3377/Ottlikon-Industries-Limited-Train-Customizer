<img src="icon/train-customizer-icon-512.png" alt="Train Customizer icon" width="256">

# Ottlikon Industries Limited: Train Customizer

Design your own trains and track types for Subway Builder in a visual in-game editor. Click a part of the train to change it: doors, seats, speed, acceleration curve, length and the tracks it runs on.

Version 1.0.0 by AdAstra37. Needs Subway Builder 1.8.7 or later. Try it on a copy of your save first.

## Install

1. Put `manifest.json` and `index.js` in a folder called `train-customizer` inside the game's mods folder. On a Mac that is `~/Library/Application Support/metro-maker4/mods/train-customizer/`.
2. In the game, open Settings > Advanced > Mod Manager. Click refresh if Train Customizer isn't listed.
3. Turn it on and click Reload Now.
4. Load a city and click the train icon in the top bar.

Quit any daily challenge first, because mods can't pause the game during one.

## Make changes

1. Edit `index.js`. Settings and slider ranges are in sections 1 and 2, colours in section 12.
2. Copy it to the mods folder again.
3. Press Cmd+Shift+R in the game.

## Good to know

- Built-in trains and tracks are shown with a Protected badge. You can view, compare and copy them, but the mod never changes them.
- Compare shows up to three trains (or three tracks) side by side. Your own can be edited there too.
- Built-in trains can't run on your custom tracks. Your own trains can run on both.
- The speed and acceleration graphs show a standing start on flat, straight track, worked out from the game's documented curve rules and its limit on how fast acceleration can change. Expect small differences from the game's own graph.
- New trains keep the acceleration curve of the train they are based on. They drop its per-track running costs, so the costs you set are the ones used.
- The track top speed is saved with the track, but the modding docs do not say whether the game applies it.
- Standing riders per m² use the space left after walls and equipment (15% of the floor) and seats (0.45 m² each). Both numbers are in section 1 of `index.js`. The real train they are compared with is in section 2.
- Saves that use a custom train or track need this mod turned on.
- Deleting a train or track only hides it. The mod still gives it to the game, so older saves that use it should keep working. Importing it again brings it back.
- Numbers can be typed as 1,500 or 1'500, and with a decimal comma or point.
- On a Mac, your library is stored in `~/Library/Application Support/metro-maker4/mod-data/train-customizer.json`, with a second copy in the game's browser storage. The newer one is used.

## Don't change these after release

Saved games and exported files depend on them.

- `id` in `manifest.json`. The game files your library under it.
- `ID_PREFIX`, `STORAGE_KEY`, `BACKUP_KEY` and `EXPORT_FORMAT` in section 1 of `index.js`.
- The names and units of saved values. Speeds are in m/s, for example.

New optional values can be added at any time. Raise `DATA_VERSION` only if an older version of the mod would misread the new layout. Raise `MOD_VERSION` together with `version` in `manifest.json` for every release.
