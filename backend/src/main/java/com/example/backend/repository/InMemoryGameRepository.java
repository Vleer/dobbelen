package com.example.backend.repository;

import com.example.backend.model.Game;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import org.springframework.stereotype.Repository;

/** Process-local game store; games are intentionally not persisted across restarts. */
@Repository
public class InMemoryGameRepository implements GameRepository {
    private final ConcurrentMap<String, Game> games = new ConcurrentHashMap<>();

    @Override
    public void save(Game game) {
        if (game != null && game.getId() != null) {
            games.put(game.getId(), game);
        }
    }

    @Override
    public Optional<Game> findById(String id) {
        return id == null ? Optional.empty() : Optional.ofNullable(games.get(id));
    }

    @Override
    public List<Game> findAll() {
        return new ArrayList<>(games.values());
    }

    @Override
    public void deleteAll() {
        games.clear();
    }
}
