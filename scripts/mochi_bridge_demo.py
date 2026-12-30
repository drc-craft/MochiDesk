"""Run from the repository with python scripts/mochi_bridge_demo.py."""
from sdk.mochi_sdk import Mochi


def main():
    bridge = Mochi()
    state = bridge.state()
    print(state)
    if state["privacy"] or state["sleeping"]:
        return
    for actor in state["actors"]:
        if not actor["busy"]:
            bridge.act(actor["id"], text="你好，来自 MochiBridge 的问候！")


if __name__ == "__main__":
    main()
