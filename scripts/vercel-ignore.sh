#!/usr/bin/env bash
# Ignored Build Step для Vercel: exit 0 = пропустить сборку, exit 1 = собирать.
# Темы repo-only слияний. Vercel ограничивает ignoreCommand в vercel.json 256 символами,
# поэтому длинная команда вынесена в этот скрипт.
case "$(git log -1 --format=%s)" in 'Merge HLEBNO OS release [repo-only-20261204]'|'Merge Telegram purchase notifications [repo-only-20261204]'|'Merge recipe Excel import [repo-only-20261205]'|'Merge clean Hlebno owner baseline [repo-only-20261206]'|'Merge clean owner bootstrap [repo-only-20261206]'|'Merge storefront accounts prototype [repo-only-20261206]'|'Merge storefront production gateway [repo-only-20261206]') exit 0;; *) exit 1;; esac
