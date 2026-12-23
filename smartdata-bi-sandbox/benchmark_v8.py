"""Same full synthetic fixture/oracle as V7; change only engine implementation."""
import benchmark_v7_consolidated as benchmark
from relational_engine_v8 import SmartDataV8Engine

if __name__ == "__main__":
    benchmark.SmartDataV7Engine = SmartDataV8Engine
    benchmark.main()
