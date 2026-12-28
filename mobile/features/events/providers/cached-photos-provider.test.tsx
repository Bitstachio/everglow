import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react-native";
import { CachedPhotosProvider } from "./cached-photos-provider";

const mockStop = jest.fn();
const mockWatch = jest.fn();
let mockUser: { id: string } | null = null;

jest.mock("@/context/auth-context", () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock("../api/watch-cached-photos", () => ({ watchCachedPhotos: (client: unknown) => mockWatch(client) }));

test("starts once someone is signed in, and stops when they leave", async () => {
  mockWatch.mockReturnValue(mockStop);
  const client = new QueryClient();
  const app = () => (
    <QueryClientProvider client={client}>
      <CachedPhotosProvider />
    </QueryClientProvider>
  );

  // The sign-in check can take a while.
  const { rerender } = await render(app());
  expect(mockWatch).not.toHaveBeenCalled();

  mockUser = { id: "user-1" };
  await rerender(app());
  expect(mockWatch).toHaveBeenCalledTimes(1);
  expect(mockWatch).toHaveBeenCalledWith(client);
  expect(mockStop).not.toHaveBeenCalled();

  mockUser = null;
  await rerender(app());
  expect(mockStop).toHaveBeenCalledTimes(1);
});
