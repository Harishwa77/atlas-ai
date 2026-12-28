from __future__ import annotations

import platform
from typing import Iterable

import numpy as np
import torch
import torch.nn.functional as F
from torch_geometric.datasets import Planetoid
from torch_geometric.nn import GCNConv


class GCN(torch.nn.Module):
    def __init__(self, in_channels: int, hidden_channels: int, out_channels: int) -> None:
        super().__init__()
        self.conv1 = GCNConv(in_channels, hidden_channels)
        self.conv2 = GCNConv(hidden_channels, out_channels)

    def forward(self, x: torch.Tensor, edge_index: torch.Tensor) -> torch.Tensor:
        x = self.conv1(x, edge_index).relu()
        x = F.dropout(x, p=0.5, training=self.training)
        return self.conv2(x, edge_index)


def run_gnn_reproduction(benchmark: str = "Cora", seeds: Iterable[int] = (41, 42, 43)) -> dict:
    if benchmark not in {"Cora", "CiteSeer", "PubMed"}:
        raise ValueError("Supported benchmarks: Cora, CiteSeer, PubMed")
    dataset = Planetoid(root="datasets/torch_geometric", name=benchmark)
    data = dataset[0]
    accuracies = []
    logs = []

    for seed in seeds:
        torch.manual_seed(seed)
        np.random.seed(seed)
        model = GCN(dataset.num_node_features, 64, dataset.num_classes)
        optimizer = torch.optim.Adam(model.parameters(), lr=0.01, weight_decay=5e-4)
        for epoch in range(200):
            model.train()
            optimizer.zero_grad()
            out = model(data.x, data.edge_index)
            loss = F.cross_entropy(out[data.train_mask], data.y[data.train_mask])
            loss.backward()
            optimizer.step()
        model.eval()
        with torch.no_grad():
            pred = model(data.x, data.edge_index).argmax(dim=1)
            accuracy = float((pred[data.test_mask] == data.y[data.test_mask]).float().mean())
        accuracies.append(accuracy)
        logs.append({"seed": seed, "test_accuracy": accuracy})

    accuracies_array = np.asarray(accuracies)
    return {
        "execution_mode": "real",
        "benchmark": benchmark,
        "model": "GCN",
        "baseline": "GCN",
        "mean_test_accuracy": float(accuracies_array.mean()),
        "std_test_accuracy": float(accuracies_array.std(ddof=1)) if len(accuracies) > 1 else 0.0,
        "runs": logs,
        "environment": {"python": platform.python_version(), "torch": torch.__version__},
    }
