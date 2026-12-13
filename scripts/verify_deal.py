#!/usr/bin/env python3
"""
Independent "verify this hand" checker, in Python, with no packages to install.

It re-creates a hand's deck from the revealed seeds using only the recipe in
docs/FAIRNESS.md. It shares no code with the game, so when the game's deck and
this script's deck match, two separate implementations agree.

Usage:
  python3 scripts/verify_deal.py --self-test
  python3 scripts/verify_deal.py --server-seed <64 hex> --client-seed <hex> [--client-seed ...] \
      --hand-id <id> [--commitment <64 hex>] [--cards "Ah Kd ..."]
"""
import argparse
import hashlib
import hmac
import struct
import sys

SCHEME = "poker-shuffle-v1"
RANKS = "23456789TJQKA"
SUITS = "cdhs"


def card_name(card: int) -> str:
    return RANKS[card >> 2] + SUITS[card & 3]


def deck_from_seeds(server_seed_hex: str, client_seeds: list[str], hand_id: str) -> list[int]:
    key = bytes.fromhex(server_seed_hex)
    message = f"{SCHEME}|{hand_id}|{','.join(client_seeds)}".encode("utf-8")
    counter = 0
    words: list[int] = []

    def next_u32() -> int:
        nonlocal counter, words
        if not words:
            block = hmac.new(key, message + struct.pack(">I", counter), hashlib.sha256).digest()
            counter += 1
            words = list(struct.unpack(">8I", block))
        return words.pop(0)

    def random_below(n: int) -> int:
        limit = 2**32 - (2**32 % n)
        while True:
            x = next_u32()
            if x < limit:
                return x % n

    deck = list(range(52))  # 2c 2d 2h 2s 3c ... As
    for i in range(51, 0, -1):
        j = random_below(i + 1)
        deck[i], deck[j] = deck[j], deck[i]
    return deck


def self_test() -> bool:
    seed = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
    commitment = hashlib.sha256(bytes.fromhex(seed)).hexdigest()
    first = " ".join(card_name(c) for c in deck_from_seeds(seed, ["abcd"], "golden-1")[:9])
    ok = (
        commitment == "630dcd2966c4336691125448bbb25b4ff412a49c732db2c8abc1b8581bd710dd"
        and first == "4h 5c 2h Tc Ad 4s 8h Jh Kc"
    )
    print(f"commitment  {commitment}\nfirst cards {first}\n{'PASS' if ok else 'FAIL'}: test vector")
    return ok


def main() -> int:
    parser = argparse.ArgumentParser(description="Re-create and check a provably fair deal.")
    parser.add_argument("--self-test", action="store_true", help="check the published test vector")
    parser.add_argument("--server-seed", help="the revealed server seed (64 hex characters)")
    parser.add_argument("--client-seed", action="append", default=[], help="a client seed (hex); repeat for several")
    parser.add_argument("--hand-id", help="the hand id")
    parser.add_argument("--commitment", help="the fingerprint published before the hand")
    parser.add_argument("--cards", help="cards dealt, in order, e.g. \"Ah Kd 7c\"")
    args = parser.parse_args()

    if args.self_test:
        return 0 if self_test() else 1
    if not args.server_seed or not args.hand_id:
        parser.error("--server-seed and --hand-id are required (or use --self-test)")

    ok = True
    if args.commitment:
        actual = hashlib.sha256(bytes.fromhex(args.server_seed)).hexdigest()
        match = actual == args.commitment.lower()
        ok &= match
        print(f"{'PASS' if match else 'FAIL'}: seed {'matches' if match else 'does NOT match'} the commitment")
    deck = [card_name(c) for c in deck_from_seeds(args.server_seed, args.client_seed, args.hand_id)]
    print("deck:", " ".join(deck))
    if args.cards:
        dealt = args.cards.split()
        match = deck[: len(dealt)] == dealt
        ok &= match
        print(f"{'PASS' if match else 'FAIL'}: the {len(dealt)} dealt cards {'match' if match else 'do NOT match'} the deck")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
