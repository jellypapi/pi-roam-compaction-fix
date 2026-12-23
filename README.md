# Compaction fix

Keeps [Pi Roam](https://pi.dev/roam)'s compaction from failing with this error:

```
Compaction failed: Summarization hit the token limit; the summary is incomplete
```

[한국어](README.ko.md)

## The problem

Pi Roam limits a compaction's summary to 13,107 output tokens, and thinking counts toward that. At a high thinking level the model can use them up before the summary is done. The compaction fails, and with an automatic one so does the message waiting for it. Later messages then run into the same failure.

Pi's CLI had the same bug and [fixed it](https://github.com/earendil-works/pi/pull/11036). For Pi Roam it is reported in [earendil-works/pi#13546](https://github.com/earendil-works/pi/issues/13546).

## What the plugin changes

- A summary thinks at most at `medium`. The conversation keeps its own thinking level.
- A summary may use the model's whole output limit instead of 13,107 tokens.

It uses the conversation's model and Pi Roam's own summary prompt. If it gets no summary, Pi Roam's own compaction takes over. There is nothing to set.

## Install

In Pi Roam, open **Plugins**, choose **Add plugin** and paste:

```
git:github.com/jellypapi/pi-roam-compaction-fix
```

Or from a terminal:

```sh
pi-roam plugin install git:github.com/jellypapi/pi-roam-compaction-fix
```

Tested with Pi Roam 1.10.0 and 1.11.0.

If another plugin also writes compaction summaries, only one of them is used.

## When to remove it

Once Pi Roam fixes this itself. The first test, "without the plugin …", fails when that happens.

## Develop

```sh
npm install --ignore-scripts
npm run check
npm test
```

## License

MIT. The summary prompt and transcript format in `prompt.ts` come from [Pi](https://github.com/earendil-works/pi), also MIT.
