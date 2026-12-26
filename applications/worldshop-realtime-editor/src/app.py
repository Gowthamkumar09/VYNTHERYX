import sys

class WorldShopEditor:
    def __init__(self):
        self.active_state = [0, 0, 0]

    def edit_rollout(self, state, edit_vector):
        if len(state) != len(edit_vector):
            raise ValueError("State and edit vector dimensions must match.")
        return [s + e for s, e in zip(state, edit_vector)]

if __name__ == "__main__":
    editor = WorldShopEditor()
    initial_state = [10, 20, 30]
    vector = [0, 5, 0]
    res = editor.edit_rollout(initial_state, vector)
    print(f"Edited State: {res}")
