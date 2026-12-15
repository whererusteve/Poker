import botsText from '../../../../content/bots.yaml?raw';
import ladderText from '../../../../content/ladder.yaml?raw';
import { loadContent } from '@poker/game';

/** Your content files, read and checked once when the game loads. */
export const CONTENT = loadContent(botsText, ladderText);
export * from '@poker/game';
